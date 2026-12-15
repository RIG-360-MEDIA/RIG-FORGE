// Plan ST4.03.01: chain and dated model ids from config/flags.json with env
// fallback; defaults equal production before the router; start-up warning for
// dead model ids (plan/evidence/provider-lifecycle-2026-12-15.md); chain pins.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  buildRouterConfig,
  DEFAULT_MODELS,
  defaultFlagsPath,
  loadFlagsFile,
  RouterConfigError,
} from '../../lib/llm/router-config'
import { isVersionedModelId, lifecycleWarnings, validateChainPins } from '../../lib/llm/model-lifecycle'

const DEC_15 = new Date('2026-12-15T06:00:00Z')

test('defaults keep production behaviour: v2 off, same order, same model ids, same breaker', () => {
  const cfg = buildRouterConfig({}, {})
  assert.equal(cfg.routerV2, false)
  assert.deepEqual(cfg.assistantOrder, ['openai', 'local', 'groq', 'gemini', 'cerebras'])
  assert.deepEqual(cfg.answerOrder, cfg.assistantOrder)
  assert.deepEqual(cfg.models, { openai: 'gpt-4.1-mini', local: 'forgie', groq: 'llama-3.3-70b-versatile', gemini: 'gemini-1.5-flash', cerebras: 'llama-3.3-70b' })
  assert.deepEqual(cfg.models, DEFAULT_MODELS)
  assert.deepEqual(cfg.breaker, { failures: 3, openMs: 30_000, windowMs: null })
})

test('flags file wins over env, env over default; sources recorded', () => {
  const cfg = buildRouterConfig(
    { ANSWER_PROVIDER_ORDER: 'openai,local', OPENAI_MODEL: 'gpt-6-luna-2026-10-01', LLM_ROUTER_V2: true },
    { OPENAI_MODEL: 'gpt-4.1-mini', GROQ_MODEL: 'openai/gpt-oss-120b', ASSISTANT_PROVIDER_ORDER: 'groq,openai' },
  )
  assert.equal(cfg.routerV2, true)
  assert.deepEqual(cfg.answerOrder, ['openai', 'local'])
  assert.deepEqual(cfg.assistantOrder, ['groq', 'openai'], 'assistant order stays the env var')
  assert.equal(cfg.models.openai, 'gpt-6-luna-2026-10-01')
  assert.equal(cfg.models.groq, 'openai/gpt-oss-120b')
  assert.equal(cfg.sources.OPENAI_MODEL, 'flags')
  assert.equal(cfg.sources.GROQ_MODEL, 'env')
  assert.equal(cfg.sources.GEMINI_MODEL, 'default')
})

test('invalid values fail fast; pre-existing breaker env vars keep their lenient default', () => {
  assert.throws(() => buildRouterConfig({ LLM_ROUTER_V2: 'maybe' }, {}), RouterConfigError)
  assert.throws(() => buildRouterConfig({ ANSWER_PROVIDER_ORDER: 'nobody' }, {}), RouterConfigError)
  assert.throws(() => buildRouterConfig({ LLM_BREAKER_FAILURES: -1 }, {}), RouterConfigError)
  assert.throws(() => buildRouterConfig({ LLM_PROVIDER_TERMS: { openai: { tier: 'local' } } }, {}), RouterConfigError)
  const cfg = buildRouterConfig({}, { LLM_BREAKER_OPEN_MS: 'abc' })
  assert.equal(cfg.breaker.openMs, 30_000)
  assert.match(cfg.warnings.join(' '), /LLM_BREAKER_OPEN_MS/)
})

test('flags file: missing means empty; broken JSON or non-object fails fast', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-'))
  assert.deepEqual(loadFlagsFile(path.join(dir, 'none.json')), {})
  const bad = path.join(dir, 'bad.json')
  fs.writeFileSync(bad, '{ not json')
  assert.throws(() => loadFlagsFile(bad), RouterConfigError)
  fs.writeFileSync(bad, '[1,2]')
  assert.throws(() => loadFlagsFile(bad), RouterConfigError)
  fs.writeFileSync(bad, '{"OPENAI_MODEL":"gpt-6-luna-2026-10-01"}')
  assert.equal(loadFlagsFile(bad).OPENAI_MODEL, 'gpt-6-luna-2026-10-01')
  assert.equal(defaultFlagsPath({ FORGE_FLAGS_FILE: bad }), bad)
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
  const unpinned = buildRouterConfig({}, {})
  const errors = validateChainPins(unpinned, DEC_15)
  assert.ok(errors.some((e) => /openai: model id gpt-4\.1-mini is not versioned/.test(e)))
  assert.ok(errors.some((e) => /groq: tier is unknown/.test(e)))
  assert.ok(errors.some((e) => /gemini: model id gemini-1\.5-flash is shut down/.test(e)))
  const pinned = buildRouterConfig({
    ANSWER_PROVIDER_ORDER: 'openai,groq,local',
    OPENAI_MODEL: 'gpt-6-luna-2026-10-01',
    GROQ_MODEL: 'openai/gpt-oss-120b',
    LLM_PROVIDER_TERMS: {
      openai: { tier: 'paid', noTraining: true },
      groq: { tier: 'paid', noTraining: true, undatedReason: 'Groq lists no dated id for gpt-oss-120b' },
    },
  }, {})
  assert.deepEqual(validateChainPins(pinned, DEC_15), [])
})

test('config pins: the repo flags file, when it sets an answer chain, passes the pin rule', () => {
  const file = path.join(process.cwd(), 'config', 'flags.json')
  const flags = loadFlagsFile(file)
  if (flags.ANSWER_PROVIDER_ORDER === undefined) return
  assert.deepEqual(validateChainPins(buildRouterConfig(flags, {})), [])
})

test('start-up: provider pools log one warning per dead model id', async () => {
  process.env.ASSISTANT_ENABLED = 'true'
  process.env.GROQ_API_KEYS = 'fake-groq-key'
  process.env.GEMINI_API_KEYS = 'fake-gemini-key'
  delete process.env.GROQ_MODEL
  delete process.env.GEMINI_MODEL
  delete process.env.FORGE_FLAGS_FILE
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
