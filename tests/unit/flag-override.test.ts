// Plan ST0.02.06 TEST (tests/api/flag-override.test.ts in the plan; here so CI's
// test:unit glob runs it): the runtime kill-switch, POST /api/admin/flags/override.
// The 8 plan cases are marked [T1]..[T8]; the rest are guards.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'

import { parseFlagsFile, resolveFlags, FLAG_DEFINITIONS, type FlagDefinition } from '../../lib/config/flags'
import { LastSeenStore, type FetchJson } from '../../lib/config/remote'
import { buildConfigStatus, type ConfigStatusDeps, type JudgedPair } from '../../lib/config/status'
import { OverrideCache, OVERRIDE_REFRESH_MS, killSwitchEnabled, type OverrideRow, type OverrideStore, type OverrideAuditEntry } from '../../lib/config/overrides'
import { b0Preset } from '../../lib/config/kill-switch'
import { handleOverrideGet, handleOverridePost, type OverrideDeps, type ResultingHash } from '../../lib/config/override-handler'
import { addJudgedPair } from '../../scripts/ops/judged-pairs.mjs'

// ── fixtures ─────────────────────────────────────────────────────────────────

// Three quality flags as they would stand after window W4: all on in flags.json.
// C1 = only W2's flag on; W3 = W2 + W3 on; W4 = all on; B0 = all off.
const DEFS: Record<string, FlagDefinition> = parseFlagsFile({
  flags: {
    // The real flags without their quality marks, so only the three fixture flags are quality flags here.
    ...Object.fromEntries(Object.entries(FLAG_DEFINITIONS).map(([k, v]) => [k, { ...v, quality: undefined, offValue: undefined }])),
    RAG_RETRIEVAL_V2: { kind: 'switch', default: '1', quality: true, offValue: '0', readBy: 'lib/rag/retrieve.ts' },
    RAG_STRUCTURE_V2: { kind: 'switch', default: '1', quality: true, offValue: '0', readBy: 'lib/rag/structure.ts' },
    RAG_ANSWER_V2: { kind: 'switch', default: '1', quality: true, offValue: '0', readBy: 'lib/rag/answer.ts' },
  },
})
const W4: Record<string, string> = {}
const W3: Record<string, string> = { RAG_ANSWER_V2: '0' }
const C1: Record<string, string> = { RAG_STRUCTURE_V2: '0', RAG_ANSWER_V2: '0' }
const PARTIAL: Record<string, string> = { RAG_RETRIEVAL_V2: '0' } // W2 off, W3 and W4 on: never measured

const CODE = 'c'.repeat(64)
const OTHER_CODE = 'e'.repeat(64)
const ENV: Record<string, string | undefined> = {
  FORGE_KILL_SWITCH: '1',
  QDRANT_URL: 'https://qdrant.example.invalid',
  BRAIN_VERSION_URL: 'https://brain.example.invalid/version',
  EMBEDDER_VERSION_URL: 'https://embed.example.invalid/embed/version',
  RAG_CORE_URL: 'https://core.example.invalid/rag',
  HF_EMBEDDING_MODEL: 'intfloat/multilingual-e5-large',
}
const BODIES = {
  aliases: { result: { aliases: [{ alias_name: 'bylaws_live', collection_name: 'bylaws_v7' }] } },
  ragCore: { git_sha: 'b'.repeat(40), image_digest: 'sha256:' + '1'.repeat(64), log_bodies: false, models: { reranker: { model_id: 'bge-reranker-v2-m3', file_hash: 'sha256:' + '2'.repeat(64), device: 'cuda:0' } } },
  embedder: { image_digest: 'sha256:' + '4'.repeat(64), model_id: 'intfloat/multilingual-e5-large', model_file_hash: 'sha256:' + '5'.repeat(64), device: 'cuda:0', log_bodies: false },
  brain: { runtime_version: 'llama.cpp b11344', quantisation: 'IQ3_XXS', chat_template_hash: 'sha256:' + '6'.repeat(64), model_file_hash: 'sha256:' + '7'.repeat(64), log_bodies: false },
}
type Which = keyof typeof BODIES
const fakeFetch = (down: Which[] = []): FetchJson => async (url) => {
  const which: Which = url.endsWith('/aliases') ? 'aliases' : url.includes('/rag/') ? 'ragCore' : url.includes('/embed/') ? 'embedder' : 'brain'
  if (down.includes(which)) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
  return JSON.parse(JSON.stringify(BODIES[which]))
}

class Clock { t = Date.parse('2026-12-15T10:00:00Z'); now = () => this.t; advance(ms: number) { this.t += ms } }

function statusDeps(clock: Clock, store: LastSeenStore, fetchJson: FetchJson, overrides: Record<string, string> = {}): ConfigStatusDeps {
  return {
    env: ENV, now: clock.now, fetchJson, store,
    dataHash: async () => ({ value: 'd'.repeat(64), reason: undefined } as never),
    build: { codeTreeHash: CODE, closureFiles: 1, builtFrom: 'a'.repeat(40) },
    judgedPairs: [], overrides, definitions: DEFS,
  }
}

/** The resulting config_hash of an override set, the way the route computes it. */
function resultingHashFn(clock: Clock, store: LastSeenStore, world: { down: Which[] }) {
  return async (overrides: Record<string, string>): Promise<ResultingHash> => {
    const s = await buildConfigStatus(statusDeps(clock, store, fakeFetch(world.down), overrides))
    return {
      configHash: s.configHash.lastKnown,
      services: Object.fromEntries(Object.entries(s.services).map(([k, o]) => [k, o.status === 'ok'
        ? { status: 'live' as const }
        : { status: o.lastSeen ? 'last-seen' as const : 'never-seen' as const, ageSeconds: o.lastSeen?.ageSeconds ?? null }])),
    }
  }
}

class MemoryStore implements OverrideStore {
  rows = new Map<string, OverrideRow>()
  audits: OverrideAuditEntry[] = []
  reads = 0
  async list() { this.reads++; return [...this.rows.values()] }
  async replace(next: Record<string, string>, meta: { setBy: string; reason: string; at: Date }, audit: OverrideAuditEntry) {
    this.rows = new Map(Object.entries(next).map(([name, value]) => [name, { name, value, setBy: meta.setBy, setAt: meta.at, reason: meta.reason }]))
    this.audits.push(audit)
  }
  async audit(entry: OverrideAuditEntry) { this.audits.push(entry) }
}

interface World {
  clock: Clock; store: MemoryStore; lastSeen: LastSeenStore; cache: OverrideCache; alerts: unknown[]; down: Which[]
  // Present in the world, never an input to the kill-switch (RT2-08): a W3 build lock and a red CI.
  buildLock: string; ci: string
}

function world(): World {
  const clock = new Clock()
  const store = new MemoryStore()
  return { clock, store, lastSeen: new LastSeenStore(), cache: new OverrideCache(async () => Object.fromEntries((await store.list()).map((r) => [r.name, r.value]))), alerts: [], down: [], buildLock: 'held by W3 build', ci: 'red' }
}

const hashOfSet = async (w: World, overrides: Record<string, string>) => (await resultingHashFn(w.clock, w.lastSeen, { down: [] })(overrides)).configHash as string

function overrideDeps(w: World, judgedPairs: JudgedPair[], over: Partial<OverrideDeps> = {}): OverrideDeps {
  return {
    env: ENV, now: w.clock.now,
    authenticate: async (req) => {
      const who = req.headers.get('x-test-user')
      return who === 'admin' ? { userId: 'admin-1', role: 'ADMIN' } : who === 'member' ? { userId: 'member-1', role: 'MEMBER' } : null
    },
    store: w.store, cache: w.cache, definitions: DEFS, judgedPairs, codeTreeHash: CODE,
    resultingHash: resultingHashFn(w.clock, w.lastSeen, w),
    alert: async (a) => { w.alerts.push(a) },
    ...over,
  }
}

const post = (body: unknown, who = 'admin') =>
  new NextRequest('http://localhost/api/admin/flags/override', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-test-user': who } })

async function seedCurrent(w: World, overrides: Record<string, string>) {
  await w.store.replace(overrides, { setBy: 'seed', reason: 'fixture', at: new Date(w.clock.now()) }, { action: 'seed' } as OverrideAuditEntry)
  w.store.audits = []
  w.cache.invalidate()
}

// ── the 8 plan cases ─────────────────────────────────────────────────────────

test('[T1] admin sets RAG_RETRIEVAL_V2=0 -> another process loader returns 0 within 60 s; config-status shows source override', async () => {
  const w = world()
  const otherProcess = new OverrideCache(async () => Object.fromEntries((await w.store.list()).map((r) => [r.name, r.value])))
  assert.deepEqual(await otherProcess.get(w.clock.now()), {})
  const judged = [{ code_tree_hash: CODE, config_hash: await hashOfSet(w, { RAG_RETRIEVAL_V2: '0' }) }]
  w.clock.advance(1000)
  const res = await handleOverridePost(post({ set: { RAG_RETRIEVAL_V2: '0' }, reason: 'retrieval v2 regression, AL-24' }), overrideDeps(w, judged))
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
  // The writing process sees it at once; another process within 60 s.
  assert.deepEqual(await w.cache.get(w.clock.now()), { RAG_RETRIEVAL_V2: '0' })
  w.clock.advance(OVERRIDE_REFRESH_MS - 1000)
  const seen = await otherProcess.get(w.clock.now())
  assert.deepEqual(seen, { RAG_RETRIEVAL_V2: '0' })
  const flag = resolveFlags(ENV, seen, DEFS).find((f) => f.name === 'RAG_RETRIEVAL_V2')
  assert.deepEqual(flag, { name: 'RAG_RETRIEVAL_V2', value: '0', source: 'override' })
  const status = await buildConfigStatus(statusDeps(w.clock, w.lastSeen, fakeFetch(), seen))
  assert.equal(status.flags.find((f) => f.name === 'RAG_RETRIEVAL_V2')?.source, 'override')
})

test('[T2] non-admin refused (403), unauthenticated refused (401); nothing written', async () => {
  const w = world()
  const d = overrideDeps(w, [])
  assert.equal((await handleOverridePost(post({ preset: 'B0', reason: 'try as member' }, 'member'), d)).status, 403)
  assert.equal((await handleOverridePost(post({ preset: 'B0', reason: 'try anonymous' }, 'nobody'), d)).status, 401)
  assert.equal((await handleOverrideGet(post({}, 'member'), d)).status, 403)
  assert.equal(w.store.rows.size, 0)
})

test('[T3] an override set whose resulting config_hash is not listed is refused, incl. an untested partial combination', async () => {
  const w = world()
  // W4, W3 and C1 are judged on this code; PARTIAL (W2 off, W3 and W4 on) never was.
  const judged = await Promise.all([W4, W3, C1].map(async (s) => ({ code_tree_hash: CODE, config_hash: await hashOfSet(w, s) })))
  const res = await handleOverridePost(post({ set: PARTIAL, reason: 'turn W2 off only' }), overrideDeps(w, judged))
  assert.equal(res.status, 409)
  const body = await res.json()
  assert.match(body.error, /not a judged/i)
  assert.equal(w.store.rows.size, 0, 'refused set not written')
  // Each flag alone "was on in a judged config", but the combination was not: per-set check, not per flag.
  assert.equal(w.store.audits.at(-1)?.allowed, false)
})

test('[T4] rollback W3 -> C1 (both listed) is allowed while W3 build lock is held and CI is red', async () => {
  const w = world()
  await seedCurrent(w, W3)
  const judged = await Promise.all([W3, C1].map(async (s) => ({ code_tree_hash: CODE, config_hash: await hashOfSet(w, s) })))
  assert.equal(w.buildLock, 'held by W3 build'); assert.equal(w.ci, 'red')
  const res = await handleOverridePost(post({ set: { RAG_STRUCTURE_V2: '0' }, reason: 'roll back W3 to C1' }), overrideDeps(w, judged))
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
  assert.deepEqual(await w.cache.get(w.clock.now()), C1)
  // The kill-switch has no build-lock, CI or deploy input at all.
  for (const f of ['lib/config/kill-switch.ts', 'lib/config/override-handler.ts', 'lib/config/overrides.ts', 'app/api/admin/flags/override/route.ts']) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /ForgeBuildLock|deploy-check|BylawsReindexRun|checks?\/runs|github/i, f)
  }
})

test('[T5] the B0 preset is always allowed: no pairs listed, code hash unknown, services never seen', async () => {
  const w = world()
  await seedCurrent(w, { RAG_RETRIEVAL_V2: '1' })
  w.down = ['ragCore', 'embedder', 'brain', 'aliases']
  const res = await handleOverridePost(post({ preset: 'B0', reason: 'quality drop, all off' }), overrideDeps(w, [], { codeTreeHash: null }))
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
  const expected = { RAG_ANSWER_V2: '0', RAG_RETRIEVAL_V2: '0', RAG_STRUCTURE_V2: '0' }
  assert.deepEqual(b0Preset(DEFS), expected)
  assert.deepEqual(await w.cache.get(w.clock.now()), expected)
  // The real flags file: the B1 and B2 quality switches (S1.08, B2 F-4) all go to their off value.
  assert.deepEqual(b0Preset(FLAG_DEFINITIONS), {
    LLM_ROUTER_V2: '0', RAG_ABSENCE_REWRITE: '0', RAG_ANSWER_LOCAL_FIRST: 'false', RAG_ANSWER_MODES: '0', RAG_CALCULATOR: '0', RAG_CROSSCHECK_SAME_PROVIDER: '0',
    RAG_CLARIFY_V2: '0', RAG_CONTEXT_V2: '0', RAG_RERANK_GATE: '0', RAG_RETRIEVAL_V2: '0', RAG_VERIFY_V2: '0',
  })
})

test('[T6] every override writes an audit row and raises an alert (accepted and refused)', async () => {
  const w = world()
  const judged = [{ code_tree_hash: CODE, config_hash: await hashOfSet(w, C1) }]
  await handleOverridePost(post({ set: C1, reason: 'roll back to C1' }), overrideDeps(w, judged))
  await handleOverridePost(post({ set: { RAG_RETRIEVAL_V2: '0' }, reason: 'also W2 off' }), overrideDeps(w, judged))
  assert.equal(w.store.audits.length, 2)
  const [ok, refused] = w.store.audits
  assert.equal(ok.allowed, true); assert.equal(ok.setBy, 'admin-1'); assert.equal(ok.reason, 'roll back to C1')
  assert.deepEqual(ok.before, {}); assert.deepEqual(ok.after, C1)
  assert.equal(ok.codeTreeHash, CODE); assert.match(String(ok.configHash), /^[0-9a-f]{64}$/)
  assert.equal(refused.allowed, false); assert.ok(refused.refusal)
  assert.equal(w.alerts.length, 2)
  assert.match(JSON.stringify(w.alerts[0]), /kill-switch/i)
})

test('[T7] a configuration listed only with different code is refused on current code', async () => {
  const w = world()
  const judged = [{ code_tree_hash: OTHER_CODE, config_hash: await hashOfSet(w, C1) }]
  const res = await handleOverridePost(post({ set: C1, reason: 'roll back to C1' }), overrideDeps(w, judged))
  assert.equal(res.status, 409)
  assert.equal(w.store.rows.size, 0)
})

test("[T8] brain /version unreachable: rollback to a recorded pair is allowed on last-seen values, age shown", async () => {
  const w = world()
  const judged = [{ code_tree_hash: CODE, config_hash: await hashOfSet(w, C1) }] // services seen live here
  w.clock.advance(5 * 60_000)
  w.down = ['brain']
  const res = await handleOverridePost(post({ set: C1, reason: 'roll back to C1, brain down' }), overrideDeps(w, judged))
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
  const body = await res.json()
  assert.equal(body.data.services.brain.status, 'last-seen')
  assert.equal(body.data.services.brain.ageSeconds, 300)
})

// ── guards ───────────────────────────────────────────────────────────────────

test('kill-switch off (FORGE_KILL_SWITCH unset): route answers 503, loader never reads the table', async () => {
  const w = world()
  assert.equal(killSwitchEnabled({}), false)
  assert.equal(killSwitchEnabled({ FORGE_KILL_SWITCH: '1' }), true)
  const res = await handleOverridePost(post({ preset: 'B0', reason: 'switch is off' }), overrideDeps(w, [], { env: {} }))
  assert.equal(res.status, 503)
  const off = new OverrideCache(async () => { w.store.reads++; return {} }, OVERRIDE_REFRESH_MS, () => false)
  assert.deepEqual(await off.get(w.clock.now()), {})
  assert.equal(w.store.reads, 0)
})

test('loader keeps the last values when the table read fails, and refreshes at most every 60 s', async () => {
  let n = 0
  let fail = false
  const cache = new OverrideCache(async () => { n++; if (fail) throw new Error('db down'); return { RAG_ANSWER_V2: '0' } })
  const t0 = 1_000_000
  assert.deepEqual(await cache.get(t0), { RAG_ANSWER_V2: '0' })
  await cache.get(t0 + 30_000)
  assert.equal(n, 1)
  fail = true
  assert.deepEqual(await cache.get(t0 + 60_000), { RAG_ANSWER_V2: '0' })
  assert.equal(n, 2)
  assert.match(String(cache.status().lastError), /db down/)
})

test('request validation: unknown flag, bad number, missing reason, both set and preset', async () => {
  const w = world()
  const d = overrideDeps(w, [])
  for (const body of [
    { set: { NOT_A_FLAG: '1' }, reason: 'unknown flag' },
    { set: { RAG_MIN_SCORE: 'abc' }, reason: 'bad number' },
    { set: { RAG_ANSWER_V2: '0' } },
    { set: { RAG_ANSWER_V2: '0' }, preset: 'B0', reason: 'both' },
    { preset: 'C9', reason: 'unknown preset' },
  ]) assert.equal((await handleOverridePost(post(body), d)).status, 400, JSON.stringify(body))
  assert.equal(w.store.rows.size, 0)
})

test('flags.json: a quality flag needs an offValue; every quality flag is read through runtimeFlag()', () => {
  assert.throws(() => parseFlagsFile({ flags: { RAG_X_V2: { kind: 'switch', default: '1', quality: true, readBy: 'x' } } }), /offValue/)
  for (const [name, def] of Object.entries(FLAG_DEFINITIONS).filter(([, d]) => d.quality)) {
    const src = readFileSync(def.readBy, 'utf8')
    // Read through runtimeFlag()/runtimeSwitch() by name, or (P5 flagOn, the router) by a loader that applies the overrides.
    assert.ok(src.includes(`'${name}'`), `${def.readBy} must name ${name}`)
    assert.match(src, /runtime(?:Flag|Switch)\(|currentOverrides\(/, `${name} must be read through runtimeFlag() so the kill-switch reaches it`)
    assert.ok(!src.includes(`process.env.${name}`), `${def.readBy} must not read ${name} from env directly`)
  }
})

test('judged-hashes.json: B0 capture appends a pair; refuses unknown, malformed and duplicate pairs', () => {
  const file = { version: 1, about: 'x', pairs: [] as unknown[] }
  const pair = { code_tree_hash: 'a'.repeat(64), config_hash: 'b'.repeat(64), label: 'B0', ledger: 'LEDGER-B0', recorded_at: '2026-12-15' }
  const next = addJudgedPair(file, pair)
  assert.equal(next.pairs.length, 1); assert.equal(file.pairs.length, 0, 'input not mutated')
  assert.throws(() => addJudgedPair(next, pair), /already listed/)
  assert.throws(() => addJudgedPair(file, { ...pair, config_hash: 'unknown' }), /64 hex/)
  assert.throws(() => addJudgedPair(file, { ...pair, ledger: '' }), /ledger/)
  const real = JSON.parse(readFileSync('config/judged-hashes.json', 'utf8'))
  assert.ok(Array.isArray(real.pairs))
})
