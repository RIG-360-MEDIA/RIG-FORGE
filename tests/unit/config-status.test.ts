// Plan ST0.02.05 TEST (tests/api/config-status.test.ts in the plan; here so CI's
// test:unit glob runs it): GET /api/config-status and its hashes (03 I-09, 06 section 1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'

import { configStatusAccess } from '../../lib/config/access'
import { deployHashFields } from '../../lib/config/deploy-fields'
import { computeDataHash, cachedDataHash, type ReadQuery, type DataHashResult } from '../../lib/config/data-hash'
import { FLAG_DEFINITIONS, parseFlagsFile, resolveFlags, SECRET_NAME, SECRET_NAME_REVIEWED } from '../../lib/config/flags'
import { fetchJson, LastSeenStore, type FetchJson } from '../../lib/config/remote'
import { buildConfigStatus, type ConfigStatusDeps } from '../../lib/config/status'

// ── fixtures ─────────────────────────────────────────────────────────────────

// Planted values, built at run time so the secret scanner sees no literal credential.
const planted = (n: number) => ['planted', 'value', String(n).padStart(4, '0')].join('-')
const SECRETS: Record<string, string> = {
  QDRANT_API_KEY: planted(1),
  OPENAI_API_KEYS: `${planted(2)},${planted(3)}`,
  GROQ_API_KEYS: planted(4),
  CF_ACCESS_CLIENT_ID: planted(5),
  CF_ACCESS_CLIENT_SECRET: planted(6),
  JWT_SECRET: planted(7),
  LOCAL_LLM_API_KEY: planted(8),
  HF_API_KEY: planted(9),
  DATABASE_URL: ['postgresql://u:', planted(10), '@db.example.invalid:5432/forge'].join(''),
  LOCAL_LLM_BASE_URL: `https://${planted(11)}.example.invalid/v1`,
  TRIJYA_NAS_BASE_URL: `https://${planted(12)}.example.invalid`,
  EVAL_ACCOUNT_USER_ID: planted(13),
}
const ENV: Record<string, string | undefined> = {
  ...SECRETS,
  QDRANT_URL: `https://${planted(12)}.example.invalid/qdrant`,
  BRAIN_VERSION_URL: `https://${planted(11)}.example.invalid/version`,
  EMBEDDER_VERSION_URL: `https://${planted(12)}.example.invalid/embed/version`,
  RENDER_GIT_COMMIT: 'a'.repeat(40),
  ASSISTANT_ENABLED: 'true',
  HF_EMBEDDING_MODEL: 'intfloat/multilingual-e5-large',
  HF_EMBEDDING_DIM: '1024',
  QDRANT_BYLAWS_COLLECTION: 'bylaws_live',
  RAG_MIN_SCORE: '0.79',
}

const RAG_CORE = {
  git_sha: 'b'.repeat(40), image_digest: 'sha256:' + '1'.repeat(64), log_bodies: false,
  models: {
    reranker: { model_id: 'BAAI/bge-reranker-v2-m3', file_hash: 'sha256:' + '2'.repeat(64), device: 'cuda:0' },
    sparse: { model_id: 'bm25', file_hash: 'sha256:' + '3'.repeat(64), device: 'cpu' },
  },
  // Not whitelisted: must never reach the output or the hash.
  debug_token: planted(14), uptime_s: 12,
}
const EMBEDDER = { image_digest: 'sha256:' + '4'.repeat(64), model_id: 'intfloat/multilingual-e5-large', model_file_hash: 'sha256:' + '5'.repeat(64), device: 'cuda:0', log_bodies: false, api_key: planted(15) }
const BRAIN = { runtime_version: 'llama.cpp b11344', quantisation: 'IQ3_XXS', chat_template_hash: 'sha256:' + '6'.repeat(64), model_file_hash: 'sha256:' + '7'.repeat(64), log_bodies: false }
const ALIASES = { result: { aliases: [{ alias_name: 'bylaws_live', collection_name: 'bylaws_v7' }, { alias_name: 'nas_live', collection_name: 'nas_v3' }] }, status: 'ok' }

type Bodies = { aliases: unknown; ragCore: unknown; embedder: unknown; brain: unknown }
const BODIES: Bodies = { aliases: ALIASES, ragCore: RAG_CORE, embedder: EMBEDDER, brain: BRAIN }

function fakeFetch(bodies: Partial<Bodies> & { down?: Array<keyof Bodies> } = {}, calls: Array<{ url: string; headers: Record<string, string> }> = []): FetchJson {
  const b = { ...BODIES, ...bodies }
  return async (url, init) => {
    calls.push({ url, headers: init.headers })
    const which: keyof Bodies = url.endsWith('/aliases') ? 'aliases' : url.includes('/rag/') ? 'ragCore' : url.includes('/embed/') ? 'embedder' : 'brain'
    if (bodies.down?.includes(which)) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    return JSON.parse(JSON.stringify(b[which]))
  }
}

const DATA: DataHashResult = { value: 'd'.repeat(64), at: '2026-12-15T00:00:00.000Z', cached: false, counts: { rules: 1, registry: 1, shelf: null }, registryFields: ['jurisdictionState'] }

function deps(over: Partial<ConfigStatusDeps> = {}): ConfigStatusDeps {
  let t = Date.parse('2026-12-15T10:00:00Z')
  return {
    env: ENV, now: () => (t += 1000), fetchJson: fakeFetch(), store: new LastSeenStore(),
    dataHash: async () => DATA,
    build: { codeTreeHash: 'c'.repeat(64), closureFiles: 167, builtFrom: 'a'.repeat(40) },
    judgedPairs: [], ...over,
  }
}

function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysDeep(x, out) }
  return out
}

// ── secrets ──────────────────────────────────────────────────────────────────

test('no secret-like name or value in the output (keys, URLs, service extras)', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = []
  const out = await buildConfigStatus(deps({ fetchJson: fakeFetch({}, calls) }))
  const text = JSON.stringify(out)
  assert.doesNotMatch(text, /planted-value-\d{4}/, 'a secret value, URL or service extra leaked')
  for (const k of keysDeep(out)) assert.ok(!SECRET_NAME.test(k), `secret-like key ${k}`)
  for (const f of out.flags) assert.ok(!SECRET_NAME.test(f.name) || SECRET_NAME_REVIEWED.has(f.name), f.name)
  // The reads themselves did authenticate (keys go to the services, never to the caller).
  assert.ok(calls.some((c) => c.headers['api-key'] === SECRETS.QDRANT_API_KEY))
  assert.ok(calls.some((c) => c.headers['CF-Access-Client-Secret'] === SECRETS.CF_ACCESS_CLIENT_SECRET))
})

test('flags whitelist refuses a secret-looking name', () => {
  assert.throws(() => parseFlagsFile({ flags: { QDRANT_API_KEY: { kind: 'string', default: null, readBy: 'x' } } }), /looks like a secret/)
  assert.throws(() => parseFlagsFile({ flags: { GITHUB_TOKEN: { kind: 'string', default: null, readBy: 'x' } } }), /looks like a secret/)
  assert.throws(() => parseFlagsFile({ flags: { DB_PASSWORD: { kind: 'string', default: null, readBy: 'x' } } }), /looks like a secret/)
  for (const name of Object.keys(FLAG_DEFINITIONS)) assert.ok(!SECRET_NAME.test(name) || SECRET_NAME_REVIEWED.has(name), name)
})

// ── access ───────────────────────────────────────────────────────────────────

test('unauthenticated request is refused (401) by the real route; non-admin 403; admin and the eval account allowed', async () => {
  const { GET } = await import('../../app/api/config-status/route')
  const res = await GET(new NextRequest('http://localhost/api/config-status'))
  assert.equal(res.status, 401)
  const body = await res.json()
  assert.equal(body.data, null)
  assert.equal(configStatusAccess(null).ok, false)
  assert.deepEqual(configStatusAccess({ userId: 'u1', role: 'MEMBER' }, {}), { ok: false, status: 403, message: 'Admin access required' })
  assert.deepEqual(configStatusAccess({ userId: 'u1', role: 'ADMIN' }, {}), { ok: true, as: 'admin' })
  assert.deepEqual(configStatusAccess({ userId: 'ev', role: 'MEMBER' }, { EVAL_ACCOUNT_USER_ID: 'ev' }), { ok: true, as: 'eval' })
  assert.equal(configStatusAccess({ userId: 'ev', role: 'MEMBER' }, { EVAL_ACCOUNT_USER_ID: '' }).ok, false)
})

test('a CRON_SECRET bearer is refused (401 alone, 403 with a member session); admin and the eval account still allowed', async () => {
  // Driver decision 2026-12-15 (judge-groupA-2 #31): I-09 / ST0.02.05 allow an
  // admin session or the eval account only; no shared-secret caller.
  const { GET } = await import('../../app/api/config-status/route')
  const secret = ['cron', planted(14)].join('-')
  const saved = process.env.CRON_SECRET
  process.env.CRON_SECRET = secret
  try {
    const res = await GET(new NextRequest('http://localhost/api/config-status', { headers: { 'x-cron-secret': secret } }))
    assert.equal(res.status, 401)
    assert.equal((await res.json()).data, null)
  } finally {
    if (saved === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = saved
  }
  const env = { CRON_SECRET: secret, EVAL_ACCOUNT_USER_ID: 'ev' }
  assert.deepEqual(configStatusAccess(null, env), { ok: false, status: 401, message: 'Authentication required' })
  assert.deepEqual(configStatusAccess({ userId: 'u1', role: 'MEMBER' }, env), { ok: false, status: 403, message: 'Admin access required' })
  assert.deepEqual(configStatusAccess({ userId: 'u1', role: 'ADMIN' }, env), { ok: true, as: 'admin' })
  assert.deepEqual(configStatusAccess({ userId: 'ev', role: 'MEMBER' }, env), { ok: true, as: 'eval' })
  assert.doesNotMatch(readFileSync('lib/config/access.ts', 'utf8'), /env\.CRON_SECRET|timingSafeEqual/)
  assert.doesNotMatch(readFileSync('app/api/config-status/route.ts', 'utf8'), /headers\.get\(.x-cron-secret.\)/)
})

test('the route checks access before anything else', () => {
  const src = readFileSync('app/api/config-status/route.ts', 'utf8')
  const body = src.slice(src.indexOf('export async function GET('))
  assert.match(body, /^export async function GET\(request: NextRequest\): Promise<NextResponse> \{\r?\n\s*const access = configStatusAccess\(await authenticateActive\(request\)\)\r?\n\s*if \(!access\.ok\) return errorResponse/)
})

// ── config_hash ──────────────────────────────────────────────────────────────

const configHashOf = async (over: Partial<ConfigStatusDeps> = {}) => (await buildConfigStatus(deps(over))).configHash.live

test('config_hash is stable for an equal configuration', async () => {
  const a = await configHashOf()
  assert.match(a, /^[0-9a-f]{64}$/)
  assert.equal(await configHashOf(), a)
  // Key order in a service body does not matter (canonical JSON).
  const reordered = Object.fromEntries(Object.entries(RAG_CORE).reverse())
  assert.equal(await configHashOf({ fetchJson: fakeFetch({ ragCore: reordered }) }), a)
})

test('config_hash changes when any flag value, model id, alias target or /version value changes', async () => {
  const a = await configHashOf()
  const changed = {
    flag: await configHashOf({ env: { ...ENV, RAG_MIN_SCORE: '0.8' } }),
    flagDefaultToEnv: await configHashOf({ env: { ...ENV, RAG_HYBRID: '1' } }),
    model: await configHashOf({ env: { ...ENV, OPENAI_MODEL: 'gpt-4.1-mini-2025-04-14' } }),
    order: await configHashOf({ env: { ...ENV, ASSISTANT_PROVIDER_ORDER: 'local,openai' } }),
    providerKeyAdded: await configHashOf({ env: { ...ENV, GEMINI_API_KEYS: 'g' } }),
    alias: await configHashOf({ fetchJson: fakeFetch({ aliases: { result: { aliases: [{ alias_name: 'bylaws_live', collection_name: 'bylaws_v8' }, { alias_name: 'nas_live', collection_name: 'nas_v3' }] } } }) }),
    ragCoreSha: await configHashOf({ fetchJson: fakeFetch({ ragCore: { ...RAG_CORE, git_sha: 'e'.repeat(40) } }) }),
    embedder: await configHashOf({ fetchJson: fakeFetch({ embedder: { ...EMBEDDER, image_digest: 'sha256:' + '8'.repeat(64) } }) }),
    brain: await configHashOf({ fetchJson: fakeFetch({ brain: { ...BRAIN, quantisation: 'Q4_K_M' } }) }),
    override: await configHashOf({ overrides: { RAG_HYBRID: '1' } }),
  }
  for (const [what, h] of Object.entries(changed)) assert.notEqual(h, a, what)
  assert.equal(changed.flagDefaultToEnv, changed.override, 'same value, different source: same hash')
})

test('config_hash does NOT change when only the commit or only the data changes', async () => {
  const a = await configHashOf()
  assert.equal(await configHashOf({ env: { ...ENV, RENDER_GIT_COMMIT: 'f'.repeat(40) } }), a)
  assert.equal(await configHashOf({ build: { codeTreeHash: '9'.repeat(64), closureFiles: 1, builtFrom: 'f'.repeat(40) } }), a)
  assert.equal(await configHashOf({ dataHash: async () => ({ ...DATA, value: 'e'.repeat(64) }) }), a)
  // Fields outside the whitelist (uptime) and log_bodies are not part of it either.
  assert.equal(await configHashOf({ fetchJson: fakeFetch({ ragCore: { ...RAG_CORE, uptime_s: 99999 } }) }), a)
})

test('an env value equal to the flags.json default gives the same config_hash', async () => {
  const a = await configHashOf({ env: { ...ENV, RAG_RRF_K: undefined } })
  assert.equal(await configHashOf({ env: { ...ENV, RAG_RRF_K: '60' } }), a)
})

// ── services_hash ────────────────────────────────────────────────────────────

test("a change of the reranker's model file or active device changes services_hash", async () => {
  const sh = async (reranker: Record<string, string>) =>
    (await buildConfigStatus(deps({ fetchJson: fakeFetch({ ragCore: { ...RAG_CORE, models: { ...RAG_CORE.models, reranker } } }) }))).servicesHash.live
  const a = await sh(RAG_CORE.models.reranker)
  assert.notEqual(await sh({ ...RAG_CORE.models.reranker, file_hash: 'sha256:' + '9'.repeat(64) }), a)
  assert.notEqual(await sh({ ...RAG_CORE.models.reranker, device: 'cpu' }), a)
  assert.equal(await sh({ ...RAG_CORE.models.reranker }), a)
})

// ── unknown services ─────────────────────────────────────────────────────────

test('a /version timeout gives "unknown" with the last-seen value and age, and keeps the last known config_hash', async () => {
  const d = deps()
  const first = await buildConfigStatus(d)
  assert.equal(first.services.ragCore.status, 'ok')
  const second = await buildConfigStatus({ ...d, fetchJson: fakeFetch({ down: ['ragCore'] }) })
  const rc = second.services.ragCore
  assert.equal(rc.status, 'unknown')
  if (rc.status !== 'unknown') return
  assert.equal(rc.reason, 'timeout')
  assert.ok(rc.lastSeen, 'last-seen value kept')
  assert.equal(rc.lastSeen!.value.git_sha, RAG_CORE.git_sha)
  assert.ok(rc.lastSeen!.ageSeconds >= 1)
  assert.equal(rc.lastSeen!.stale, false)
  assert.equal(second.servicesHash.live, 'unknown')
  assert.equal(second.configHash.live, 'unknown')
  assert.equal(second.configHash.lastKnown, first.configHash.live, 'AL-23 compares the last known config_hash: unchanged')
  assert.equal(second.servicesHash.lastKnown, first.servicesHash.live)
  assert.equal(second.judged.pairListed, null, 'unknown blocks a new L6 claim')
  assert.equal(second.reranker.model, 'BAAI/bge-reranker-v2-m3')
})

test('a service never seen is "unknown" with no last-seen value; unconfigured services say so', async () => {
  const out = await buildConfigStatus(deps({ fetchJson: fakeFetch({ down: ['brain'] }), env: { ...ENV, EMBEDDER_VERSION_URL: undefined } }))
  assert.deepEqual(out.services.brain, { status: 'unknown', reason: 'timeout', lastSeen: null })
  assert.deepEqual(out.services.embedder, { status: 'unknown', reason: 'not configured: EMBEDDER_VERSION_URL', lastSeen: null })
  assert.equal(out.configHash.lastKnown, null)
})

test('a hanging service is cut off at 2 s (real HTTP)', async () => {
  const server = createServer(() => { /* never answers */ })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  try {
    const t0 = Date.now()
    const out = await buildConfigStatus(deps({
      fetchJson,
      env: { RAG_CORE_VERSION_URL: `http://127.0.0.1:${port}/version` },
    }))
    const ms = Date.now() - t0
    assert.equal(out.services.ragCore.status, 'unknown')
    assert.equal(out.services.ragCore.status === 'unknown' && out.services.ragCore.reason, 'timeout')
    assert.ok(ms >= 1900 && ms < 4000, `took ${ms} ms`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

// ── judged pairs, aliases, provider chain ────────────────────────────────────

test('the (code_tree_hash, config_hash) pair is reported as listed only when both match', async () => {
  const live = await configHashOf()
  const listed = async (pairs: Array<{ code_tree_hash: string; config_hash: string }>) => (await buildConfigStatus(deps({ judgedPairs: pairs }))).judged.pairListed
  assert.equal(await listed([{ code_tree_hash: 'c'.repeat(64), config_hash: live }]), true)
  assert.equal(await listed([{ code_tree_hash: '0'.repeat(64), config_hash: live }]), false)
  assert.equal(await listed([]), false)
  const unbaked = await buildConfigStatus(deps({ build: { codeTreeHash: null, closureFiles: null, builtFrom: null } }))
  assert.equal(unbaked.codeTreeHash.value, 'unknown')
  assert.equal(unbaked.judged.pairListed, null)
})

test('alias targets are read live; provider chain shows models and configured flags only', async () => {
  const out = await buildConfigStatus(deps())
  assert.deepEqual(out.collections.bylaws, { configured: 'bylaws_live', target: 'bylaws_v7', isAlias: true })
  assert.deepEqual(out.collections.nas, { configured: 'nas_documents', target: 'nas_documents', isAlias: false })
  assert.deepEqual(out.providerChain.map((p) => [p.provider, p.model, p.configured]), [
    ['openai', 'gpt-4.1-mini', true], ['local', 'forgie', true], ['groq', 'llama-3.3-70b-versatile', true],
    ['gemini', 'gemini-1.5-flash', false], ['cerebras', 'llama-3.3-70b', false],
  ])
  assert.equal(out.servedCommit, 'a'.repeat(40))
  assert.deepEqual(out.flags.find((f) => f.name === 'RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.79, source: 'env' })
  assert.deepEqual(out.flags.find((f) => f.name === 'RAG_RRF_K'), { name: 'RAG_RRF_K', value: 60, source: 'flags.json' })
})

// ── flags.json = the code's defaults (production behaviour unchanged) ────────

function codeDefault(src: string, name: string): string | number | undefined {
  const re = new RegExp(`process\\.env\\.${name}\\b(?:\\?\\.trim\\(\\))?\\)?\\s*(?:\\?\\?|\\|\\|)\\s*('[^']*'|[0-9_.]+(?:\\s*\\*\\s*[0-9_.]+)*)`)
  const m = re.exec(src)
  if (!m) return undefined
  if (m[1] === "''") return undefined // `?? ''` only guards .trim(): same as no default
  if (m[1].startsWith("'")) return m[1].slice(1, -1)
  return m[1].split('*').map((x) => Number(x.trim().replace(/_/g, ''))).reduce((a, b) => a * b, 1)
}

// A file that reads its flags through this loader (resolveFlags over FLAG_DEFINITIONS, e.g. the
// #37 router in lib/llm/router-config.ts) takes the flags.json default by construction; it must
// name the flag and import the loader, and must not also read the env var directly.
const LOADER_IMPORT = /from '(?:\.\.\/config|@\/lib\/config)\/flags'/

test('every flags.json default equals the fallback in the code that reads it', () => {
  for (const [name, def] of Object.entries(FLAG_DEFINITIONS)) {
    const src = readFileSync(def.readBy, 'utf8')
    // A quality flag read through runtimeFlag() (kill-switch, ST0.02.06) takes the flags.json default by construction.
    // Same for any flag read through runtimeFlag()/runtimeSwitch() by name (S1.08: B1 settings, B2 timeouts),
    // or a P5/router switch read through an override-aware loader that names it.
    if (!src.includes(`process.env.${name}`) && (src.includes(`runtimeFlag('${name}'`) || src.includes(`runtimeSwitch('${name}'`))) continue
    if (def.quality && !src.includes(`process.env.${name}`) && src.includes(`'${name}'`) && /runtimeSwitch\(|currentOverrides\(/.test(src)) continue
    if (!src.includes(`process.env.${name}`) && LOADER_IMPORT.test(src) && /\bresolveFlags\(/.test(src)) {
      assert.ok(src.includes(`'${name}'`), `${name} is not named by ${def.readBy}, which reads flags through the loader`)
      continue
    }
    assert.ok(src.includes(`process.env.${name}`), `${name} is not read by ${def.readBy}`)
    const fromCode = codeDefault(src, name)
    if (def.default === null) assert.equal(fromCode, undefined, `${name}: the code has a default (${String(fromCode)}) but flags.json says null`)
    else assert.equal(fromCode, def.default, `${name}: flags.json default differs from ${def.readBy}`)
  }
})

test('resolveFlags precedence: override > env > flags.json; empty env shown as set', () => {
  const byName = (env: Record<string, string | undefined>, o: Record<string, string> = {}) => new Map(resolveFlags(env, o).map((f) => [f.name, f]))
  assert.deepEqual(byName({}).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.5, source: 'flags.json' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '0.79' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.79, source: 'env' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '0.79' }, { RAG_MIN_SCORE: '0.6' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.6, source: 'override' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: '', source: 'env' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: 'abc' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 'abc', source: 'env' })
})

// ── data_hash ────────────────────────────────────────────────────────────────

type Db = { tables: string[]; columns: string[]; rules: Record<string, unknown>[]; registry: Record<string, unknown>[]; shelf: Record<string, unknown>[] }
const DB: Db = {
  tables: ['Rule', 'RagDocument', 'ApprovedAnswer'],
  columns: ['id', 'organizationId', 'jurisdictionState', 'status', 'reviewStatus', 'version', 'familyId', 'supersedesId', 'effectiveFrom', 'fileName'],
  rules: [{ id: 'r1', organizationId: 'trijya', parameter: 'far', value: '2.5', originalText: 'FAR 2.5' }],
  registry: [{ id: 'd1', organizationId: 'trijya', jurisdictionState: 'UK', status: 'notified', reviewStatus: 'approved', version: '1' }],
  shelf: [{ id: 's1', version: '1' }],
}
function fakeDb(db: Db, log: string[] = []): ReadQuery {
  return (async (sql: string) => {
    log.push(sql)
    if (sql.includes('information_schema.tables')) return db.tables.map((table_name) => ({ table_name }))
    if (sql.includes('information_schema.columns')) return db.columns.map((column_name) => ({ column_name }))
    if (sql.includes('FROM "Rule"')) return db.rules
    if (sql.includes('FROM "RagDocument"')) return db.registry
    if (sql.includes('FROM "ApprovedAnswer"')) return db.shelf
    throw new Error('unexpected SQL')
  }) as ReadQuery
}

test('data_hash changes when an approved rule, a scope registry field or a shelf entry changes', async () => {
  const h = async (db: Db) => (await computeDataHash(fakeDb(db))).hash
  const a = await h(DB)
  assert.equal(await h(structuredClone(DB)), a)
  assert.notEqual(await h({ ...DB, rules: [{ ...DB.rules[0], value: '3.0' }] }), a, 'rule value')
  assert.notEqual(await h({ ...DB, rules: [{ ...DB.rules[0], originalText: 'FAR 2.50' }] }), a, 'rule text')
  assert.notEqual(await h({ ...DB, rules: [] }), a, 'rule removed')
  assert.notEqual(await h({ ...DB, registry: [{ ...DB.registry[0], jurisdictionState: 'UP' }] }), a, 'jurisdictionState')
  assert.notEqual(await h({ ...DB, registry: [{ ...DB.registry[0], reviewStatus: 'proposed' }] }), a, 'approval state')
  assert.notEqual(await h({ ...DB, registry: [{ ...DB.registry[0], version: '2' }] }), a, 'edition')
  assert.notEqual(await h({ ...DB, shelf: [{ id: 's1', version: '2' }] }), a, 'shelf entry version')
  assert.notEqual(await h({ ...DB, tables: ['Rule', 'RagDocument'] }), a, 'shelf table absent')
})

test('data_hash reads only approved rules, only whitelisted registry columns that exist, SELECT only', async () => {
  const log: string[] = []
  const r = await computeDataHash(fakeDb(DB, log))
  assert.ok(log.every((s) => /^\s*SELECT\b/i.test(s)), 'read-only statements')
  assert.match(log.find((s) => s.includes('FROM "Rule"'))!, /"reviewStatus" = 'approved'/)
  assert.deepEqual(r.registryFields, ['jurisdictionState', 'status', 'reviewStatus', 'version', 'familyId', 'supersedesId', 'effectiveFrom'])
  assert.ok(!log.some((s) => s.includes('"fileName"')), 'fileName is not a scope or version field')
})

test('data_hash is cached for 10 minutes and a DB failure is "unknown", not an error', async () => {
  let reads = 0
  let t = 0
  const cached = cachedDataHash(async () => { reads++; return computeDataHash(fakeDb(DB)) }, () => t)
  const first = await cached()
  t = 9 * 60_000
  const second = await cached()
  assert.equal(reads, 1)
  assert.equal(second.value, first.value)
  assert.ok('cached' in second && second.cached)
  t = 11 * 60_000
  await cached()
  assert.equal(reads, 2)
  const failing = cachedDataHash(async () => { throw new Error('connection refused') })
  assert.deepEqual(await failing(), { value: 'unknown', reason: 'database read failed' })
})
