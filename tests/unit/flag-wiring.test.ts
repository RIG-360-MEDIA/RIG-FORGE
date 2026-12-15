// S1.08 / B2 flag wiring (plan ST0.02.06; missing-items 2, 3; B2 plan F-4):
// every B1 and B2 switch is a quality flag in config/flags.json, read through
// the one flag grammar via runtimeFlag(), so the kill-switch can turn each one
// off on its own and the B0 preset turns them all off. The B1 tuned settings
// and the B2 timeouts are read through the same loader, so config/flags.json
// (and therefore config_hash) holds the values that actually run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { FLAG_DEFINITIONS } from '../../lib/config/flags'
import * as overrides from '../../lib/config/overrides'
import { OverrideCache } from '../../lib/config/overrides'
import { b0Preset } from '../../lib/config/kill-switch'
import { retrievalV2Enabled, contextV2Enabled, v2Settings } from '../../lib/rag/v2/settings'
import * as p5 from '../../lib/rag/answer-v2/flags'
import { answerProviders } from '../../lib/rag/answer'
import { getRouterConfig, resetRouterConfig } from '../../lib/llm/router-config'
import { crossCheckPreference, crossCheckSameProviderOn } from '../../lib/rag/crosscheck-provider'
import { localLlmTimeoutMs, requestTimeoutMs } from '../../lib/llm/timeouts'

type Env = Record<string, string | undefined>

/** B1 (S1.08 bundle) and B2 (answers) switches; each must be a quality flag. */
const B1_SWITCHES = ['RAG_RETRIEVAL_V2', 'RAG_RERANK_GATE', 'RAG_CONTEXT_V2', 'RAG_ABSENCE_REWRITE'] as const
const B2_SWITCHES = ['LLM_ROUTER_V2', 'RAG_ANSWER_LOCAL_FIRST', 'RAG_CROSSCHECK_SAME_PROVIDER', 'RAG_VERIFY_V2', 'RAG_ANSWER_MODES', 'RAG_CALCULATOR', 'RAG_CLARIFY_V2'] as const
const SWITCHES = [...B1_SWITCHES, ...B2_SWITCHES] as const
type Switch = (typeof SWITCHES)[number]

/** B1 tuned retrieval settings (S1.01 E2/E3/E7) and B2 values that must come from flags.json. */
const SETTINGS = [
  'RAG_POOL', 'RAG_FUSION', 'RAG_FUSION_SIDE', 'RAG_RRF_K', 'RAG_UNSCOPED_WEIGHT', 'RAG_UNVERIFIED_OTHER_STATE_PENALTY',
  'RAG_OLDER_EDITION_PENALTY', 'RAG_SOFT_BOOSTS', 'RAG_MATCH_BOOST', 'RAG_RERANK_TIMEOUT_MS', 'RAG_RERANK_INPUT',
  'RAG_RERANK_POLICY', 'RAG_RERANK_THRESHOLD', 'RAG_RERANK_RELAX', 'RAG_RERANK_FLOOR', 'RAG_RERANK_LANG_THRESHOLDS',
  'RAG_MMR_LAMBDA', 'RAG_RERANK_MAX_PAIRS', 'RAG_CONTEXT_WINDOW_TOKENS', 'RAG_ANSWER_MAX_OUTPUT_TOKENS',
  'RAG_CONTEXT_HISTORY_RESERVE_TOKENS', 'RAG_CONTEXT_MAX_UNITS', 'RAG_CONTEXT_NEIGHBOURS', 'RAG_PROMPT_VARIANT',
  'RAG_V2_BYLAWS_COLLECTION', 'RAG_V2_DENSE_VECTOR', 'RAG_V2_SPARSE_VECTOR',
  'LOCAL_LLM_TIMEOUT_MS', 'ASSISTANT_REQUEST_TIMEOUT_MS', 'LOCAL_LLM_MODEL', 'ANSWER_PROVIDER_ORDER', 'LLM_PROVIDER_TERMS',
] as const

/** What the answer path reads for each switch (true = on). */
function reader(name: Switch, env: Env): boolean {
  switch (name) {
    case 'RAG_RETRIEVAL_V2': return retrievalV2Enabled(env)
    case 'RAG_RERANK_GATE': return v2Settings(env).rerankGate
    case 'RAG_CONTEXT_V2': return v2Settings(env).contextV2
    case 'RAG_ABSENCE_REWRITE': return v2Settings(env).absenceRewrite
    case 'RAG_VERIFY_V2': return p5.verifyV2On(env)
    case 'RAG_ANSWER_MODES': return p5.answerModesOn(env)
    case 'RAG_CALCULATOR': return p5.calculatorOn(env)
    case 'RAG_CLARIFY_V2': return p5.clarifyV2On(env)
    case 'RAG_ANSWER_LOCAL_FIRST': return !(answerProviders(env).exclude ?? []).includes('local')
    case 'RAG_CROSSCHECK_SAME_PROVIDER': return crossCheckSameProviderOn(undefined, env)
    case 'LLM_ROUTER_V2': return withProcessEnv(env, () => { resetRouterConfig(); return getRouterConfig().routerV2 })
  }
}

/** getRouterConfig() reads process.env (start-up semantics); run it under this env. */
function withProcessEnv<T>(env: Env, fn: () => T): T {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try { return fn() } finally {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    resetRouterConfig()
  }
}

/** Registers a loaded process cache holding these overrides; returns a restore function. */
async function withOverrides(set: Record<string, string>): Promise<void> {
  const cache = new OverrideCache(async () => ({ ...set }), 60_000, () => true)
  overrides.setProcessOverrideCache(cache)
  await cache.get(Date.now())
}

/** Env with every switch on (LLM_ROUTER_V2 only through an override: on, it is refused while call sites are unclassed). */
function allOnEnv(): Env {
  const env: Env = { FORGE_KILL_SWITCH: '1' }
  for (const n of SWITCHES) if (n !== 'LLM_ROUTER_V2') env[n] = n === 'RAG_ANSWER_LOCAL_FIRST' ? 'true' : '1'
  return env
}

test('every B1 and B2 switch is a quality flag in config/flags.json with an offValue in the one grammar', () => {
  for (const name of SWITCHES) {
    const def = FLAG_DEFINITIONS[name]
    assert.ok(def, `${name} is missing from config/flags.json`)
    assert.equal(def.kind, 'switch', `${name}: kind`)
    assert.equal(def.quality, true, `${name} must be a quality flag so the kill-switch B0 preset reaches it`)
    assert.ok(['', '0', 'false'].includes(String(def.offValue)), `${name}: offValue must be off in the one grammar`)
    assert.equal(def.onWhen, undefined, `${name}: read through the one grammar, not a legacy onWhen`)
    assert.equal(def.offWhen, undefined, `${name}: read through the one grammar, not a legacy offWhen`)
  }
  const preset = b0Preset(FLAG_DEFINITIONS)
  for (const name of SWITCHES) assert.ok(name in preset, `B0 preset must set ${name}`)
})

test('every B1 tuned setting and B2 value is defined in config/flags.json (so it is part of config_hash)', () => {
  for (const name of SETTINGS) assert.ok(FLAG_DEFINITIONS[name], `${name} is missing from config/flags.json`)
})

test('kill-switch: the B0 preset turns every B1 and B2 switch off in the answer path, though env says on', async () => {
  const env = allOnEnv()
  try {
    await withOverrides({})
    for (const name of SWITCHES) {
      if (name === 'LLM_ROUTER_V2') continue
      assert.equal(reader(name, env), true, `${name} is on from env before the override`)
    }
    await withOverrides(b0Preset(FLAG_DEFINITIONS))
    for (const name of SWITCHES) assert.equal(reader(name, env), false, `${name} must be off under the B0 preset`)
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
  }
})

test('kill-switch: each switch can be turned off on its own; the others stay on', async () => {
  const env = allOnEnv()
  try {
    for (const name of SWITCHES) {
      if (name === 'LLM_ROUTER_V2') continue
      await withOverrides({ [name]: String(FLAG_DEFINITIONS[name]?.offValue ?? '0') })
      for (const other of SWITCHES) {
        if (other === 'LLM_ROUTER_V2') continue
        // Each reader is independent; contextV2Enabled() (v2 path only) is checked below.
        const expected: boolean = other !== name
        assert.equal(reader(other, env), expected, `override ${name} off: ${other} should be ${expected ? 'on' : 'off'}`)
      }
      assert.equal(contextV2Enabled(env), name !== 'RAG_RETRIEVAL_V2' && name !== 'RAG_CONTEXT_V2')
    }
    // LLM_ROUTER_V2: an override wins over env in both directions that can be built today.
    await withOverrides({ LLM_ROUTER_V2: '0' })
    assert.equal(reader('LLM_ROUTER_V2', { ...env, LLM_ROUTER_V2: '1' }), false)
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
  }
})

test('kill-switch override reaches the B1 tuned settings and the B2 timeouts', async () => {
  const env: Env = { FORGE_KILL_SWITCH: '1', RAG_POOL: '150', RAG_PROMPT_VARIANT: 'current' }
  try {
    await withOverrides({ RAG_POOL: '120', RAG_PROMPT_VARIANT: 'short', RAG_RERANK_THRESHOLD: '0.42', RAG_FUSION: 'dbsf' })
    const s = v2Settings(env)
    assert.equal(s.pool, 120)
    assert.equal(s.context.promptVariant, 'short')
    assert.equal(s.rerank.threshold, 0.42)
    assert.equal(s.fusion, 'dbsf')
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
  }
})

test('a switch value outside the grammar is off (fail safe), never on', () => {
  const env: Env = { RAG_RETRIEVAL_V2: 'yes', RAG_VERIFY_V2: 'on', RAG_ANSWER_LOCAL_FIRST: 'TRUE ' }
  assert.equal(retrievalV2Enabled(env), false)
  assert.equal(p5.verifyV2On(env), false)
  // 'TRUE ' is on in the grammar (trimmed, any case).
  assert.equal(!(answerProviders(env).exclude ?? []).includes('local'), true)
})

test('cold start: primeOverrides() waits for the first override read, so the first request already sees the kill-switch', async () => {
  const prime = (overrides as Record<string, unknown>).primeOverrides as ((now?: number, timeoutMs?: number) => Promise<void>) | undefined
  assert.equal(typeof prime, 'function', 'lib/config/overrides.ts must export primeOverrides()')
  const savedKs = process.env.FORGE_KILL_SWITCH
  process.env.FORGE_KILL_SWITCH = '1'
  try {
    let resolveLoad: (v: Record<string, string>) => void = () => {}
    const cache = new OverrideCache(() => new Promise((r) => { resolveLoad = r }), 60_000, () => true)
    overrides.setProcessOverrideCache(cache)
    const env: Env = { FORGE_KILL_SWITCH: '1', RAG_RETRIEVAL_V2: '1' }
    const primed = prime!(Date.now(), 2_000)
    setTimeout(() => resolveLoad({ RAG_RETRIEVAL_V2: '0' }), 30)
    await primed
    assert.equal(retrievalV2Enabled(env), false, 'the first read after priming must see the override')
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
    if (savedKs === undefined) delete process.env.FORGE_KILL_SWITCH
    else process.env.FORGE_KILL_SWITCH = savedKs
  }
})

test('the process override cache is shared through globalThis (one cache per process, whatever the bundle)', () => {
  const has = (overrides as Record<string, unknown>).hasProcessOverrideCache as (() => boolean) | undefined
  assert.equal(typeof has, 'function', 'lib/config/overrides.ts must export hasProcessOverrideCache()')
  const cache = new OverrideCache(async () => ({}), 60_000, () => true)
  overrides.setProcessOverrideCache(cache)
  try {
    const slot = (globalThis as Record<symbol, unknown>)[Symbol.for('forge.flagRuntime')] as { cache?: unknown } | undefined
    assert.equal(slot?.cache, cache)
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
  }
})

// ── static: no direct env read of a B1/B2 flag anywhere in the app ───────────

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) sourceFiles(p, out)
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\./.test(name)) out.push(p)
  }
  return out
}

test('no file in app/ or lib/ reads a B1/B2 flag from the environment directly (only through runtimeFlag)', () => {
  const names = [...SWITCHES, ...SETTINGS]
  const offenders: string[] = []
  for (const file of [...sourceFiles('app'), ...sourceFiles('lib')]) {
    if (file.replace(/\\/g, '/').startsWith('lib/config/')) continue
    const src = readFileSync(file, 'utf8')
    for (const n of names) {
      if (new RegExp(`\\benv\\??\\.${n}\\b|\\benv\\[['"]${n}['"]\\]`).test(src)) offenders.push(`${file}: ${n}`)
    }
    if (/env\[name\]/.test(src) && /RAG_VERIFY_V2|RAG_ANSWER_MODES/.test(src)) offenders.push(`${file}: env[name] for P5 flags`)
  }
  assert.deepEqual(offenders, [])
})

test("each switch's readBy file reads it through runtimeFlag()/runtimeSwitch() (or the router's override-aware loader)", () => {
  for (const name of SWITCHES) {
    const def = FLAG_DEFINITIONS[name]
    assert.ok(def, name)
    const src = readFileSync(def.readBy, 'utf8')
    assert.ok(src.includes(`'${name}'`), `${def.readBy} must name ${name}`)
    assert.match(src, /runtime(?:Flag|Switch)\(|currentOverrides\(/, `${def.readBy} must read ${name} through runtimeFlag()/runtimeSwitch()`)
  }
})

// ── B2 judge items (evidence/B2/prs.md flag registry note, PR #74 / #75) ────

test('RAG_CROSSCHECK_SAME_PROVIDER: a mistyped value fails closed to off (today\'s cross-check), never throws in the answer path', () => {
  for (const v of ['yes', 'on', '2']) {
    assert.equal(crossCheckSameProviderOn(undefined, { RAG_CROSSCHECK_SAME_PROVIDER: v }), false, v)
    assert.equal(crossCheckSameProviderOn(v), false, v)
    assert.doesNotThrow(() => crossCheckPreference('local', v))
    assert.deepEqual(crossCheckPreference('local', v), { deprioritize: ['local'] }, `${v}: off = draft provider to the back`)
  }
})

test('RAG_CROSSCHECK_SAME_PROVIDER: the kill-switch reaches it in the answer path (B0 and a single-flag override)', async () => {
  const env: Env = { FORGE_KILL_SWITCH: '1', RAG_CROSSCHECK_SAME_PROVIDER: '1' }
  const savedEnv = process.env.RAG_CROSSCHECK_SAME_PROVIDER
  const savedKs = process.env.FORGE_KILL_SWITCH
  process.env.RAG_CROSSCHECK_SAME_PROVIDER = '1'
  process.env.FORGE_KILL_SWITCH = '1'
  try {
    await withOverrides({})
    assert.equal(crossCheckSameProviderOn(undefined, env), true)
    // answer.ts calls crossCheckPreference(draft.meta?.provider) with no raw value: the runtime read.
    assert.deepEqual(crossCheckPreference('local'), { deprioritize: ['openai', 'groq', 'gemini', 'cerebras'] })
    await withOverrides({ RAG_CROSSCHECK_SAME_PROVIDER: '0' })
    assert.equal(crossCheckSameProviderOn(undefined, env), false)
    assert.deepEqual(crossCheckPreference('local'), { deprioritize: ['local'] })
  } finally {
    overrides.setProcessOverrideCache(null as unknown as OverrideCache)
    if (savedEnv === undefined) delete process.env.RAG_CROSSCHECK_SAME_PROVIDER; else process.env.RAG_CROSSCHECK_SAME_PROVIDER = savedEnv
    if (savedKs === undefined) delete process.env.FORGE_KILL_SWITCH; else process.env.FORGE_KILL_SWITCH = savedKs
  }
})

test('LLM timeouts keep today\'s defaults on merge (chat on gpt-4.1 unchanged); 120000 is a B2 flags-PR value', () => {
  // Driver decision 16 Dec: the 27B timeouts (120000 each, B2 plan F-8) go into the B2 bundle flags PR only.
  assert.equal(FLAG_DEFINITIONS.LOCAL_LLM_TIMEOUT_MS?.default, 25000)
  assert.equal(FLAG_DEFINITIONS.ASSISTANT_REQUEST_TIMEOUT_MS?.default, 45000)
  assert.equal(localLlmTimeoutMs({}), 25000)
  assert.equal(requestTimeoutMs({}), 45000)
  // The B2 bundle (flags.json value, Render env or an override) is what the calls then use; garbage keeps today's default.
  assert.equal(requestTimeoutMs({ ASSISTANT_REQUEST_TIMEOUT_MS: '120000' }), 120000)
  assert.equal(localLlmTimeoutMs({ LOCAL_LLM_TIMEOUT_MS: '120000' }), 120000)
  assert.equal(localLlmTimeoutMs({ LOCAL_LLM_TIMEOUT_MS: 'abc' }), 25000)
  assert.equal(requestTimeoutMs({ ASSISTANT_REQUEST_TIMEOUT_MS: '-1' }), 45000)
})

test('ANSWER_PROVIDER_ORDER: whenUnset describes router v2 off and on (PR #74)', () => {
  assert.equal(FLAG_DEFINITIONS.ANSWER_PROVIDER_ORDER?.whenUnset, 'v2 off: ASSISTANT_PROVIDER_ORDER; v2 on: local first, then ASSISTANT_PROVIDER_ORDER')
})
