// Bundle B2 (answers), PR B2a: router v2 data-class wiring (plan WP-34,
// ST4.03.01-04; red team RT-B-08; evidence B2 b2-plan.md F-1, F-9, F-10).
//
// LLM_ROUTER_V2 is refused at start-up while lib/llm/unclassed-call-sites.json
// is non-empty. B2a gives every router call site its data class, so the list
// is empty and v2 can start; with v2 on and no ANSWER_PROVIDER_ORDER the answer
// chain puts the local host (the t7 27B, D-02) first, the existing members as
// failover. The assistant order (non-RAG features) never moves (RT3-16).
// Everything stays off by default: LLM_ROUTER_V2 unset = production unchanged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { callArgs, scanUnclassed } from './egress-callsites.test'
import { buildRouterConfig } from '../../lib/llm/router-config'
import { DATA_CLASSES, gatedOrder, type DataClass } from '../../lib/llm/egress'

const ROOT = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('B2a: no router call site is unclassed, so the generated list is empty', () => {
  assert.deepEqual(scanUnclassed(), {})
  assert.deepEqual(JSON.parse(read('lib/llm/unclassed-call-sites.json')), {})
})

test('B2a: LLM_ROUTER_V2 can start with the repo\'s real generated list (env, override)', () => {
  assert.equal(buildRouterConfig({ LLM_ROUTER_V2: 'true' }).routerV2, true)
  assert.equal(buildRouterConfig({}, { overrides: { LLM_ROUTER_V2: '1' } }).routerV2, true)
  assert.equal(buildRouterConfig({}).routerV2, false, 'unset stays off: merging changes nothing live')
})

/** The class each former call site must name (what its prompt carries). */
const SITES: Array<{ file: string; call: string; cls: RegExp }> = [
  { file: 'app/api/github/assist/route.ts', call: 'generate', cls: /dataClass:\s*'assistant_github'/ },
  { file: 'app/api/google/gmail/assist/route.ts', call: 'generate', cls: /dataClass:\s*'assistant_gmail'/ },
  { file: 'app/api/google/meet/schedule/route.ts', call: 'generate', cls: /dataClass:\s*'assistant_meet'/ },
  { file: 'lib/assistant/daily-log-draft.ts', call: 'generate', cls: /dataClass:\s*'assistant_daily_log'/ },
  { file: 'lib/assistant/standup-digest.ts', call: 'generate', cls: /dataClass:\s*'assistant_standup'/ },
  // whatsapp-handler and chat/forgie are stricter than one class: a history that holds office text must count as office text too.
  { file: 'lib/assistant/whatsapp-handler.ts', call: 'generate', cls: /dataClass:\s*officeText \? \['assistant_whatsapp', 'nas'\] : 'assistant_whatsapp'/ },
  { file: 'lib/chat/forgie.ts', call: 'generate', cls: /dataClass:\s*officeText \? \['assistant_chat', 'nas'\] : 'assistant_chat'/ },
  { file: 'lib/proposals.ts', call: 'selectNextModel', cls: /dataClass:\s*'assistant_proposals'/ },
]

test('B2a: each former call site names the class of what it carries', () => {
  for (const s of SITES) {
    const calls = callArgs(read(s.file), s.call)
    assert.ok(calls.length >= 1, `${s.file}: ${s.call}( not found`)
    for (const a of calls) assert.match(a, s.cls, `${s.file}: ${s.call}( without ${s.cls}`)
  }
})

test('B2a: proposals no longer call the AI SDK directly (the model comes from the gated selection)', () => {
  const src = read('lib/proposals.ts')
  assert.doesNotMatch(src, /import\s*\{[^}]*\bgenerateText\b[^}]*\}\s*from\s*'ai'/)
})

test('B2a: answer.ts: a bylaws draft is class bylaws; a NAS answer is class nas; the cross-check keeps the class', () => {
  const src = read('lib/rag/answer.ts')
  const calls = callArgs(src, 'streamPlainAnswer')
  assert.equal(calls.length, 2)
  for (const a of calls) assert.match(a, /\bdataClass\b/)
  assert.match(src, /dataClass:\s*DataClass\s*=\s*r\.source === 'bylaws' \? 'bylaws' : 'nas'/, 'class from the passages\' source, NAS when not bylaws (fail closed)')
})

test('B2a: v2 on and ANSWER_PROVIDER_ORDER unset: the local host (27B) is first, then the assistant order; assistant order unchanged', () => {
  const on = buildRouterConfig({ LLM_ROUTER_V2: 'true' }, { unclassed: {} })
  assert.deepEqual(on.answerOrder, ['local', 'openai', 'groq', 'gemini', 'cerebras'])
  assert.deepEqual(on.assistantOrder, ['openai', 'local', 'groq', 'gemini', 'cerebras'])
  const custom = buildRouterConfig({ LLM_ROUTER_V2: 'true', ASSISTANT_PROVIDER_ORDER: 'groq,openai' }, { unclassed: {} })
  assert.deepEqual(custom.answerOrder, ['local', 'groq', 'openai'])
  const explicit = buildRouterConfig({ LLM_ROUTER_V2: 'true', ANSWER_PROVIDER_ORDER: 'openai,local' }, { unclassed: {} })
  assert.deepEqual(explicit.answerOrder, ['openai', 'local'], 'an explicit chain is kept as written')
  const off = buildRouterConfig({})
  assert.deepEqual(off.answerOrder, off.assistantOrder, 'v2 off: unchanged')
})

test('B2a non-RAG smoke: v2 on, default terms: every assistant feature keeps today\'s provider order (TH-15(e))', () => {
  const cfg = buildRouterConfig({ LLM_ROUTER_V2: 'true' }, { unclassed: {} })
  const order = cfg.assistantOrder
  const assistant = DATA_CLASSES.filter((c) => c.startsWith('assistant_'))
  assert.equal(assistant.length, 10)
  for (const cls of assistant) assert.deepEqual(gatedOrder(order, cls as DataClass, cfg), order, cls)
  // F-9, F-10 (recorded, not changed here): NAS is local only, and bylaws
  // without LLM_PROVIDER_TERMS has no cloud failover.
  assert.deepEqual(gatedOrder(order, 'nas', cfg), ['local'])
  assert.deepEqual(gatedOrder(order, 'bylaws', cfg), ['local'])
  assert.deepEqual(gatedOrder(order, undefined, cfg), ['local'], 'no class = NAS (fail closed)')
})
