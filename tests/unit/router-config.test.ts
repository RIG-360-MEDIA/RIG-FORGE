// Plan ST4.03.01: chain and dated model ids, read through the ONE flags loader
// of PR #31 (lib/config/flags.ts + config/flags.json, plan D-21, ST0.02.05):
// same file format, same precedence (override > env > flags.json default), the
// one switch grammar (lib/config/flags.ts parseSwitch: on = "1"/"true", off =
// unset/""/"0"/"false", anything else refused at start-up) (red team RT-B-09). Defaults equal production before the router; start-up
// warning for dead model ids; chain pins. LLM_ROUTER_V2 is refused while any
// router call site sends without a data class, however it is switched on
// (RT-B-08).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { FLAG_DEFINITIONS, parseFlagsFile, resolveFlags } from '../../lib/config/flags'
import {
  buildRouterConfig,
  DEFAULT_MODELS,
  MODEL_VARS,
  ROUTER_FLAG_NAMES,
  RouterConfigError,
} from '../../lib/llm/router-config'
import { isVersionedModelId, lifecycleWarnings, validateChainPins } from '../../lib/llm/model-lifecycle'

const DEC_15 = new Date('2026-12-15T06:00:00Z')

/** Flag values as env strings (objects as JSON). */
export function asEnv(o: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)]))
}
const NONE = { unclassed: {} } // a build with every call site classed (lets LLM_ROUTER_V2 on)

test('defaults keep production behaviour: v2 off, same order, same model ids, same breaker', () => {
  const cfg = buildRouterConfig({})
  assert.equal(cfg.routerV2, false)
  assert.deepEqual(cfg.assistantOrder, ['openai', 'local', 'groq', 'gemini', 'cerebras'])
  assert.deepEqual(cfg.answerOrder, cfg.assistantOrder)
  assert.deepEqual(cfg.models, { openai: 'gpt-4.1-mini', local: 'forgie', groq: 'llama-3.3-70b-versatile', gemini: 'gemini-1.5-flash', cerebras: 'llama-3.3-70b' })
  assert.deepEqual(cfg.models, DEFAULT_MODELS)
  assert.deepEqual(cfg.breaker, { failures: 3, openMs: 30_000, windowMs: null })
})

test('RT-B-09: precedence is #31\'s: override > env > flags.json default; sources use #31\'s names', () => {
  const cfg = buildRouterConfig(
    { ANSWER_PROVIDER_ORDER: 'openai,local', OPENAI_MODEL: 'gpt-6-luna-2026-10-01', GROQ_MODEL: 'openai/gpt-oss-120b', ASSISTANT_PROVIDER_ORDER: 'groq,openai', LLM_ROUTER_V2: 'true' },
    { ...NONE, overrides: { GROQ_MODEL: 'groq-override' } },
  )
  assert.equal(cfg.routerV2, true)
  assert.deepEqual(cfg.answerOrder, ['openai', 'local'])
  assert.deepEqual(cfg.assistantOrder, ['groq', 'openai'])
  assert.equal(cfg.models.openai, 'gpt-6-luna-2026-10-01')
  assert.equal(cfg.models.groq, 'groq-override')
  assert.equal(cfg.sources.OPENAI_MODEL, 'env')
  assert.equal(cfg.sources.GROQ_MODEL, 'override')
  assert.equal(cfg.sources.GEMINI_MODEL, 'flags.json')
})

test('RT-B-09: identical parsing: every router flag resolves exactly as #31\'s resolveFlags does', () => {
  const envs: Record<string, string>[] = [
    {},
    { OPENAI_MODEL: 'x-2026-01-01', LLM_BREAKER_FAILURES: '5', LLM_BREAKER_OPEN_MS: '12000', ANSWER_PROVIDER_ORDER: 'local' },
    { LLM_ROUTER_V2: 'false', LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL: '9000', LLM_BREAKER_WINDOW_MS: '60000', GEMINI_MODEL: 'g-001' },
  ]
  for (const env of envs) {
    const cfg = buildRouterConfig(env)
    const ref = new Map(resolveFlags(env).map((f) => [f.name, f]))
    for (const name of ROUTER_FLAG_NAMES) {
      assert.ok(ref.has(name), `${name} is defined in config/flags.json (#31 format)`)
      assert.equal(cfg.sources[name], ref.get(name)!.source, `${name}: same source as resolveFlags`)
    }
    for (const [p, v] of Object.entries(MODEL_VARS)) assert.equal(cfg.models[p as keyof typeof MODEL_VARS], ref.get(v)!.value, v)
    assert.equal(cfg.breaker.failures, ref.get('LLM_BREAKER_FAILURES')!.value)
    assert.equal(cfg.breaker.openMs, ref.get('LLM_BREAKER_OPEN_MS')!.value)
    assert.equal(cfg.firstTokenMs.local, ref.get('LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL')!.value)
  }
  // #31's own precedence cases, unchanged (same assertions as tests/unit/config-status.test.ts on feat/p0-config-status)
  const byName = (env: Record<string, string | undefined>, o: Record<string, string> = {}) => new Map(resolveFlags(env, o).map((f) => [f.name, f]))
  assert.deepEqual(byName({}).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.5, source: 'flags.json' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '0.79' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.79, source: 'env' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '0.79' }, { RAG_MIN_SCORE: '0.6' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: 0.6, source: 'override' })
  assert.deepEqual(byName({ RAG_MIN_SCORE: '' }).get('RAG_MIN_SCORE'), { name: 'RAG_MIN_SCORE', value: '', source: 'env' })
})

test('RT-B-09: config/flags.json is #31\'s format only (no top-level flag keys), and the defaults equal the code', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'config', 'flags.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual(Object.keys(raw).sort(), ['about', 'flagGrammar', 'flags', 'version'], 'a top-level flag (the old #37 format) would be silently ignored')
  parseFlagsFile(raw, { requireGrammar: true })
  assert.throws(() => parseFlagsFile({ LLM_ROUTER_V2: true }), /"flags" must be an object/)
  for (const [p, v] of Object.entries(MODEL_VARS)) assert.equal(FLAG_DEFINITIONS[v]!.default, DEFAULT_MODELS[p as keyof typeof MODEL_VARS], v)
  assert.equal(FLAG_DEFINITIONS.LLM_ROUTER_V2!.kind, 'switch')
  assert.equal(FLAG_DEFINITIONS.LLM_ROUTER_V2!.onWhen, undefined, 'a new flag reads through the one grammar, no legacy onWhen')
  assert.equal(FLAG_DEFINITIONS.LLM_ROUTER_V2!.default, null, 'off unless switched on')
})

test('RT-B-09: LLM_ROUTER_V2 reads through the one grammar: 1/true on, ""/0/false off; anything else refused, never silently off', () => {
  for (const v of ['true', '1', 'TRUE', ' True ']) assert.equal(buildRouterConfig({ LLM_ROUTER_V2: v }, NONE).routerV2, true, JSON.stringify(v))
  for (const v of ['false', '0', '', 'FALSE']) assert.equal(buildRouterConfig({ LLM_ROUTER_V2: v }, NONE).routerV2, false, JSON.stringify(v))
  for (const v of ['yes', 'on', '2', ' maybe ']) {
    assert.throws(() => buildRouterConfig({ LLM_ROUTER_V2: v }, NONE), RouterConfigError, JSON.stringify(v))
  }
  assert.equal(buildRouterConfig({}, { ...NONE, overrides: { LLM_ROUTER_V2: '1' } }).routerV2, true)
  assert.throws(() => buildRouterConfig({}, { ...NONE, overrides: { LLM_ROUTER_V2: 'yes' } }), RouterConfigError)
})

test('RT-B-08: LLM_ROUTER_V2 is refused while any call site is unclassed, from env, override or flags.json alike', () => {
  const list = { 'lib/rag/answer.ts': 2 }
  assert.throws(() => buildRouterConfig({ LLM_ROUTER_V2: 'true' }, { unclassed: list }), /LLM_ROUTER_V2 is refused.*lib\/rag\/answer\.ts/)
  assert.throws(() => buildRouterConfig({}, { unclassed: list, overrides: { LLM_ROUTER_V2: 'true' } }), RouterConfigError)
  const defs = { ...FLAG_DEFINITIONS, LLM_ROUTER_V2: { ...FLAG_DEFINITIONS.LLM_ROUTER_V2!, default: 'true' } }
  assert.throws(() => buildRouterConfig({}, { unclassed: list, definitions: defs }), RouterConfigError)
  assert.equal(buildRouterConfig({}, { unclassed: list }).routerV2, false, 'off: nothing to refuse')
  // the repo's real generated list: the env cannot switch v2 on while it is non-empty
  assert.throws(() => buildRouterConfig({ LLM_ROUTER_V2: 'true' }), RouterConfigError)
})

test('invalid values fail fast; pre-existing breaker env vars keep their lenient default', () => {
  assert.throws(() => buildRouterConfig({ ANSWER_PROVIDER_ORDER: 'nobody' }), RouterConfigError)
  assert.throws(() => buildRouterConfig({}, { overrides: { LLM_BREAKER_FAILURES: '-1' } }), RouterConfigError)
  assert.throws(() => buildRouterConfig(asEnv({ LLM_PROVIDER_TERMS: { openai: { tier: 'local' } } })), RouterConfigError)
  assert.throws(() => buildRouterConfig({ LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD: 'abc' }), RouterConfigError)
  const cfg = buildRouterConfig({ LLM_BREAKER_OPEN_MS: 'abc' })
  assert.equal(cfg.breaker.openMs, 30_000)
  assert.match(cfg.warnings.join(' '), /LLM_BREAKER_OPEN_MS/)
})

test('lifecycle: the default ids on 15 Dec 2026 warn dead, deprecated and unverified', () => {
  const w = lifecycleWarnings(DEFAULT_MODELS, ['openai', 'groq', 'gemini', 'cerebras', 'local'], DEC_15)
  assert.equal(w.length, 4)
  assert.match(w.find((x) => x.startsWith('gemini')) ?? '', /gemini-1\.5-flash is DEAD/)
  assert.match(w.find((x) => x.startsWith('groq')) ?? '', /llama-3\.3-70b-versatile is DEAD .*gpt-oss-120b/)
  assert.match(w.find((x) => x.startsWith('openai')) ?? '', /deprecated, shuts down 2027-01-14 \(30 days\)/)
  assert.match(w.find((x) => x.startsWith('cerebras')) ?? '', /no confirmed lifecycle status/)
  assert.deepEqual(lifecycleWarnings(DEFAULT_MODELS, ['local'], DEC_15), [], 'only configured providers warn')
  assert.match(lifecycleWarnings(DEFAULT_MODELS, ['openai'], new Date('2027-01-15T00:00:00Z'))[0] ?? '', /gpt-4\.1-mini is DEAD/)
})

test('versioned model ids', () => {
  for (const id of ['gpt-4.1-mini-2025-04-14', 'claude-x-20250514', 'gemini-2.0-flash-001']) assert.ok(isVersionedModelId(id), id)
  for (const id of ['gpt-4.1-mini', 'openai/gpt-oss-120b', 'gemini-1.5-flash', 'llama-3.3-70b']) assert.ok(!isVersionedModelId(id), id)
})

test('config pins: every cloud member of the answer chain is versioned (or has a reason) and paid', () => {
  const unpinned = buildRouterConfig({})
  const errors = validateChainPins(unpinned, DEC_15)
  assert.ok(errors.some((e) => /openai: model id gpt-4\.1-mini is not versioned/.test(e)))
  assert.ok(errors.some((e) => /groq: tier is unknown/.test(e)))
  assert.ok(errors.some((e) => /gemini: model id gemini-1\.5-flash is shut down/.test(e)))
  const pinned = buildRouterConfig(asEnv({
    ANSWER_PROVIDER_ORDER: 'openai,groq,local',
    OPENAI_MODEL: 'gpt-6-luna-2026-10-01',
    GROQ_MODEL: 'openai/gpt-oss-120b',
    LLM_PROVIDER_TERMS: {
      openai: { tier: 'paid', noTraining: true },
      groq: { tier: 'paid', noTraining: true, undatedReason: 'Groq lists no dated id for gpt-oss-120b' },
    },
  }))
  assert.deepEqual(validateChainPins(pinned, DEC_15), [])
})

test('config pins: the repo flags file, when it sets an answer chain, passes the pin rule', () => {
  if (FLAG_DEFINITIONS.ANSWER_PROVIDER_ORDER?.default == null) return
  assert.deepEqual(validateChainPins(buildRouterConfig({})), [])
})

test('start-up: provider pools log one warning per dead model id', async () => {
  process.env.ASSISTANT_ENABLED = 'true'
  process.env.GROQ_API_KEYS = 'fake-groq-key'
  process.env.GEMINI_API_KEYS = 'fake-gemini-key'
  delete process.env.GROQ_MODEL
  delete process.env.GEMINI_MODEL
  const seen: string[] = []
  const warn = console.warn
  console.warn = (...args: unknown[]) => { seen.push(args.map(String).join(' ')) }
  try {
    const { getPoolStatus, selectNextModel } = await import('../../lib/llm/provider')
    getPoolStatus()
    getPoolStatus()
    const lines = seen.filter((l) => l.startsWith('[llm-lifecycle]'))
    assert.equal(lines.filter((l) => /groq: model llama-3\.3-70b-versatile is DEAD/.test(l)).length, 1, 'once per process')
    assert.equal(lines.filter((l) => /gemini: model gemini-1\.5-flash is DEAD/.test(l)).length, 1)
    assert.ok(!lines.some((l) => l.includes('fake-groq-key')), 'no key in the log')
    // An explicit order (router v2) replaces ASSISTANT_PROVIDER_ORDER.
    assert.equal(selectNextModel({ order: ['gemini', 'groq'] })?.provider, 'gemini')
  } finally {
    console.warn = warn
  }
})
