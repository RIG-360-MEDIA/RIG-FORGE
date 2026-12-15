// Bundle B2 (answers), PR B2b: the bylaws answer is a draft plus a cross-check,
// and the cross-check DEPRIORITISES the draft's provider (lib/rag/answer.ts).
// With the 27B first in the answer chain, the 27B would write the draft and
// gpt-4.1 the text the user sees, while the B2 eval (no cloud key) measures
// the 27B writing both (evidence B2 b2-plan.md F-3, waiver W2-40).
// RAG_CROSSCHECK_SAME_PROVIDER on: the cross-check stays on the draft's
// provider, and moves to the next member only when that provider fails.
// Off (default, unset): today's behaviour, unchanged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { crossCheckPreference, crossCheckSameProviderOn } from '../../lib/rag/crosscheck-provider'
import { buildRouterConfig, PROVIDER_NAMES, setRouterConfig } from '../../lib/llm/router-config'

test('B2b: off by default; the one flag grammar (1/true on; unset/""/0/false off; anything else off, fail closed)', () => {
  assert.equal(crossCheckSameProviderOn(undefined), false)
  for (const v of ['', '0', 'false', 'FALSE']) assert.equal(crossCheckSameProviderOn(v), false, v)
  for (const v of ['1', 'true', ' TRUE ']) assert.equal(crossCheckSameProviderOn(v), true, v)
  // Judge (S1.08 flag wiring): a value outside the grammar fails CLOSED to off, so a typo never breaks a bylaws answer.
  for (const v of ['yes', 'on', '2']) assert.equal(crossCheckSameProviderOn(v), false, v)
})

test('B2b: off = today: the draft\'s provider goes to the back of the order for the cross-check', () => {
  assert.deepEqual(crossCheckPreference('local', undefined), { deprioritize: ['local'] })
  assert.deepEqual(crossCheckPreference('openai', '0'), { deprioritize: ['openai'] })
  assert.deepEqual(crossCheckPreference(undefined, undefined), {}, 'no draft provider: no preference')
})

test('B2b: on = the draft\'s provider stays first; every other member is behind it as failover', () => {
  const pref = crossCheckPreference('local', '1')
  assert.ok(pref.deprioritize && !pref.deprioritize.includes('local'))
  assert.deepEqual([...pref.deprioritize].sort(), PROVIDER_NAMES.filter((p) => p !== 'local').sort())
  assert.deepEqual(crossCheckPreference(undefined, '1'), {})
})

test('B2b: through the real selection with router v2 (27B first): on keeps the 27B, off moves to gpt-4.1, a failed 27B fails over', async () => {
  process.env.ASSISTANT_ENABLED = 'true'
  process.env.OPENAI_API_KEYS = 'fake-openai-key'
  process.env.LOCAL_LLM_BASE_URL = 'http://127.0.0.1:9/v1'
  const warn = console.warn
  console.warn = () => {}
  try {
    const { selectNextModel } = await import('../../lib/llm/provider')
    const cfg = buildRouterConfig({
      LLM_ROUTER_V2: 'true',
      ANSWER_PROVIDER_ORDER: 'local,openai',
      OPENAI_MODEL: 'gpt-4.1-2025-04-14',
      LLM_PROVIDER_TERMS: JSON.stringify({ openai: { tier: 'paid', noTraining: true } }),
    }, { unclassed: {} })
    setRouterConfig(cfg)
    const check = (pref: ReturnType<typeof crossCheckPreference>, exclude: ('local' | 'openai')[] = []) =>
      selectNextModel({ order: cfg.answerOrder, dataClass: 'bylaws', exclude, ...pref })?.provider
    assert.equal(check(crossCheckPreference('local', undefined)), 'openai', 'off: gpt-4.1 writes what the user sees (today)')
    assert.equal(check(crossCheckPreference('local', '1')), 'local', 'on: the 27B writes the draft and the checked text')
    assert.equal(check(crossCheckPreference('local', '1'), ['local']), 'openai', 'on, 27B unavailable: the next member checks')
  } finally {
    setRouterConfig(null)
    console.warn = warn
  }
})

test('B2b: answer.ts takes the cross-check preference from crossCheckPreference (no hard-coded deprioritize)', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'lib', 'rag', 'answer.ts'), 'utf8')
  assert.match(src, /\.\.\.crossCheckPreference\(draft\.meta\?\.provider\)/)
  assert.doesNotMatch(src, /deprioritize:\s*\[draft\.meta\.provider\]/)
})
