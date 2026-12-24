// Each model service is asked in its own form (line 7): tools, results, pictures, thinking, half answers and faults. The
// pretend services refuse what the real ones refuse by their own pages, so a wrong question is an error here too.
import assert from 'node:assert/strict'
import test, { after, before, beforeEach } from 'node:test'

import { openAiStyleCaller, sizeReader } from '@/lib/coworkers/model-client'
import { ModelFault, type ModelAsk, type ModelMessage, type ModelReply, type ModelRow } from '@/lib/coworkers/model-door'
import { readOffers } from '@/lib/coworkers/service-list'
import { SERVICES, serviceOf } from '@/lib/coworkers/services'
import { isSealed } from '@/lib/coworkers/wire'
import { GROQ_LIST, OPENROUTER_LIST, pretendChat, pretendClaude, pretendGemini, pretendInternet, pretendOpenAi, type Heard, type Internet, type Script } from './pretend-services'

let net: Internet
let script: Script = () => ({ text: 'ok' })
const KEYS: Record<string, string> = { anthropic: 'pretend-key-claude', openai: 'pretend-key-openai', azure: 'pretend-key-azure', google: 'pretend-key-google', groq: 'pretend-key-groq', openrouter: 'pretend-key-router', cerebras: 'pretend-key-cerebras' }
const REMOTE: Record<string, string> = { anthropic: 'claude-test-1', openai: 'gpt-test-1', azure: 'my-own-name', google: 'gemini-test-1', groq: 'groq-test-1', openrouter: 'maker/router-test-1', cerebras: 'cerebras-test-1' }
const next: Script = (n, h) => script(n, h)
before(async () => {
  net = await pretendInternet({
    'api.anthropic.com': pretendClaude(next), 'api.openai.com': pretendOpenAi(next), 'firm.openai.azure.com': pretendOpenAi(next, 'pretend-key-azure', 'api-key'), 'generativelanguage.googleapis.com': pretendGemini(next),
    'api.groq.com': pretendChat(next, KEYS.groq!, GROQ_LIST), 'openrouter.ai': pretendChat(next, KEYS.openrouter!, OPENROUTER_LIST), 'api.cerebras.ai': pretendChat(next, KEYS.cerebras!, [{ id: 'cerebras-test-1' }]),
  })
})
after(async () => net.close())
beforeEach(() => { net.heard.length = 0; script = () => ({ text: 'ok' }) })

const row = (service: string, over: Partial<ModelRow> = {}): ModelRow => ({
  organizationId: 'firm-a', id: service, name: service, remoteModel: REMOTE[service]!, address: serviceOf(service)!.address ?? 'https://firm.openai.azure.com/openai/v1/', keyRef: service, isPrivate: false, workAllowed: true, paidNoTraining: true,
  contextTokens: 100_000, maxOutput: 20_000, inMicros: BigInt(1), outMicros: BigInt(1), marks: ['tools'], backupId: null, service, settings: serviceOf(service)!.thinks ? { thinking: { told: 'none', levels: service === 'anthropic' ? ['low', 'medium', 'high'] : [], room: 6000, keep: true } } : {}, ...over,
})
const caller = (): ReturnType<typeof openAiStyleCaller> => openAiStyleCaller({ keyFor: async (ref) => KEYS[ref] ?? null, outbound: net.outbound, againMs: [1, 1, 1] })
const send = (m: ModelRow, ask: Partial<ModelAsk>): Promise<ModelReply> => caller()(m, { messages: [{ role: 'user', text: 'hi' }], tools: [], maxOutput: 1000, think: 'normal', ...ask }, new AbortController().signal)
const TOOLS = [{ name: 'web__open', description: 'Opens a page.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } }]
const SYSTEM: ModelMessage = { role: 'system', text: 'You are careful.' }

/** What the engine does with an answer: calls get names of ours, results follow, and a short note stands at the end of each question only. */
async function talk(m: ModelRow, rounds: number, change?: (talk: ModelMessage[], round: number) => ModelMessage[], notes = true): Promise<{ messages: ModelMessage[]; replies: ModelReply[] }> {
  let messages: ModelMessage[] = [SYSTEM, { role: 'user', text: 'Compare the two pages.' }]
  const replies: ModelReply[] = []
  for (let r = 1; r <= rounds; r++) {
    messages = change?.(messages, r) ?? messages
    const reply = await send(m, { messages: [...messages, ...(notes ? [{ role: 'user' as const, text: `Keep in mind. Round ${r}.` }] : [])], tools: TOOLS })
    replies.push(reply)
    const calls = reply.toolCalls.map((c, i) => ({ ...c, id: `t${r}c${i}` }))
    messages = [...messages, { role: 'assistant', text: reply.text, ...(calls.length > 0 ? { toolCalls: calls } : {}), ...(reply.thought ? { thought: reply.thought } : {}) }, ...calls.map((c): ModelMessage => ({ role: 'tool', callId: c.id, text: `<data>result of ${c.args}</data>` }))]
    if (calls.length === 0) messages.push({ role: 'user', text: 'Go on.' })
  }
  return { messages, replies }
}
const two: Script = (n) => (n >= 3 ? { think: 'enough', text: 'Both say 3 m.' } : { think: `step ${n}`, text: n === 0 ? 'I look at both.' : '', calls: [{ name: 'web__open', args: { url: `https://a.example/${n}` } }, { name: 'web__open', args: { url: `https://b.example/${n}`, note: 'दो' } }] })

for (const service of ['anthropic', 'openai', 'azure', 'google', 'groq', 'cerebras', 'openrouter']) {
  test(`${service}: a talk of four rounds with two calls each comes through, in its own form`, async () => {
    script = two
    const { replies } = await talk(row(service), 4)
    assert.deepEqual(replies.map((r) => r.finish), ['tool-calls', 'tool-calls', 'tool-calls', 'stop'])
    assert.deepEqual(replies[1]!.toolCalls.map((c) => [c.name, JSON.parse(c.args)]), [['web__open', { url: 'https://a.example/1' }], ['web__open', { url: 'https://b.example/1', note: 'दो' }]])
    assert.deepEqual([replies[0]!.text, replies[3]!.text, replies[3]!.tokensIn, replies[3]!.tokensOut], ['I look at both.', 'Both say 3 m.', 100, 30])
    const last = net.heard.at(-1)!
    const said = JSON.stringify(last.body)
    for (const part of ['You are careful.', 'Compare the two pages.', 'https://b.example/2', 'result of', 'Keep in mind. Round 4.', 'दो', 'Opens a page.']) assert.ok(said.includes(part), part)
    assert.equal(last.body.model ?? 'gemini-test-1', REMOTE[service])
    assert.ok(!last.path.includes(KEYS[service]!), 'the key is never in an address')
    for (const r of replies) assert.ok(!JSON.stringify(r).includes(KEYS[service]!))
  })
}

const thinkingIn = (h: Heard): string[] => (h.body.messages as Array<{ content: Array<{ type: string; thinking?: string }> }>).flatMap((m) => m.content.filter((c) => c.type === 'thinking').map((c) => c.thinking!))

test('Claude gets all of its thinking back while nothing before it changed, with the notes of that moment', async () => {
  script = two
  await talk(row('anthropic'), 4)
  assert.deepEqual(thinkingIn(net.heard.at(-1)!), ['step 0', 'step 1', 'step 2'])
  assert.ok(JSON.stringify(net.heard.at(-1)!.body).includes('Keep in mind. Round 1.'))
  assert.deepEqual((net.heard.at(-1)!.body.output_config as { effort: string }).effort, 'medium')
})

test('Claude: where a result was put away, the thinking after it stays out, and what it thinks from then on is kept', async () => {
  script = (n) => (n >= 6 ? { text: 'done' } : { think: `step ${n}`, calls: [{ name: 'web__open', args: { url: `https://a.example/${n}` } }] })
  const { replies } = await talk(row('anthropic'), 7, (m, r) => (r === 4 ? m.map((x) => (x.role === 'tool' && x.callId === 't2c0' ? { ...x, text: '(put away)' } : x)) : m))
  assert.equal(replies.at(-1)!.text, 'done')
  // The first two still fit. The third came after the changed result. From round 4 on nothing changed again.
  assert.deepEqual(thinkingIn(net.heard[3]!), ['step 0', 'step 1'])
  assert.deepEqual(thinkingIn(net.heard.at(-1)!), ['step 0', 'step 1', 'step 3', 'step 4', 'step 5'])
})

test('Claude: with thinking gone from the middle, only the run after the hole goes along', async () => {
  script = (n) => (n >= 4 ? { text: 'done' } : { think: `step ${n}`, calls: [{ name: 'web__open', args: { url: `https://a.example/${n}` } }] })
  const hole = (m: ModelMessage[], r: number): ModelMessage[] => (r === 5 ? m.map((x) => (x.role === 'assistant' && x.toolCalls?.[0]?.id === 't2c0' ? { role: 'assistant', text: x.text, toolCalls: x.toolCalls } : x)) : m)
  await talk(row('anthropic'), 5, hole, false)
  assert.deepEqual(thinkingIn(net.heard.at(-1)!), ['step 2', 'step 3'])
  // With a note of that moment gone along with the thinking, what came after it fits no more. Less goes along, and it is no error.
  await talk(row('anthropic'), 5, hole)
  assert.deepEqual(thinkingIn(net.heard.at(-1)!), ['step 0'])
})

test('thinking goes back only to the model that wrote it: not to another service, not to another model, not to ours', async () => {
  script = two
  const { messages } = await talk(row('anthropic'), 2)
  assert.ok(messages.some((m) => m.role === 'assistant' && isSealed(m.thought ?? '')))
  net.hosts.set('inside.example', pretendChat(() => ({ text: 'mine' }), 'x', []))
  for (const m of [row('openai'), row('google'), row('groq', { settings: { thinking: { told: 'none', levels: [], room: 10, keep: true } } }), row('anthropic', { remoteModel: 'claude-other' })]) {
    script = () => ({ text: 'I go on.' })
    const r = await send(m, { messages: [...messages, { role: 'user', text: 'Go on.' }], tools: TOOLS })
    assert.equal(r.text, 'I go on.', m.id)
    assert.ok(!/"sealed"|"signature":|step 0/.test(JSON.stringify(net.heard.at(-1)!.body)), m.id)
  }
  // Open thinking of a model of ours is nobody else's either.
  await send(row('anthropic'), { messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'yes', thought: 'an inside thought' }, { role: 'user', text: 'go' }] })
  assert.ok(!JSON.stringify(net.heard.at(-1)!.body).includes('an inside thought'))
})

test('a call half written, a refusal and an empty answer are never carried out or shown as an answer', async () => {
  const call = [{ name: 'web__open', args: { url: 'https://a.exa' } }]
  for (const [service, stop] of [['anthropic', 'max_tokens'], ['openai', 'length'], ['google', 'MAX_TOKENS']] as const) {
    script = () => ({ text: 'The first part', calls: call, stop })
    const r = await send(row(service), { tools: TOOLS })
    assert.deepEqual([r.text, r.toolCalls, r.finish], ['The first part', [], 'length'], service)
  }
  for (const [service, stop] of [['anthropic', 'refusal'], ['google', 'blocked'], ['google', 'SAFETY'], ['google', 'MALFORMED_FUNCTION_CALL']] as const) {
    script = () => ({ text: 'Half of someth', calls: call, stop })
    const r = await send(row(service), { tools: TOOLS })
    assert.deepEqual([r.text, r.toolCalls, r.finish, r.thought], ['', [], 'other', undefined], stop)
    assert.ok(r.tokensIn > 0, 'it is paid for all the same')
  }
})

test('a picture goes along in each form', async () => {
  const messages: ModelMessage[] = [{ role: 'user', text: 'What is this?', image: { type: 'image/png', data: 'QUJD' } }]
  await send(row('anthropic'), { messages })
  assert.deepEqual((net.heard.at(-1)!.body.messages as Array<{ content: unknown[] }>)[0]!.content, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }, { type: 'text', text: 'What is this?' }])
  await send(row('openai'), { messages })
  assert.deepEqual((net.heard.at(-1)!.body.input as Array<{ content: unknown[] }>)[0]!.content, [{ type: 'input_text', text: 'What is this?' }, { type: 'input_image', image_url: 'data:image/png;base64,QUJD', detail: 'auto' }])
  await send(row('google'), { messages })
  assert.deepEqual((net.heard.at(-1)!.body.contents as Array<{ parts: unknown[] }>)[0]!.parts, [{ text: 'What is this?' }, { inlineData: { mimeType: 'image/png', data: 'QUJD' } }])
})

test('faults: too long, busy, wrong key and a changed address are told apart, and no word of it holds the key', async () => {
  const say = (service: string, status: number, body: unknown, headers?: Record<string, string>): void => { net.hosts.set(new URL(row(service).address).hostname, () => ({ status, body, ...(headers ? { headers } : {}) })) }
  const kept = new Map(net.hosts)
  const cases: Array<[string, number, unknown, string]> = [
    ['anthropic', 400, { type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 210000 tokens > 200000 maximum' } }, 'too-long'],
    ['openai', 400, { error: { message: 'Your input exceeds the context window of this model.', code: 'context_length_exceeded' } }, 'too-long'],
    ['google', 400, { error: { message: 'The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).' } }, 'too-long'],
    ['openai', 200, { status: 'failed', error: { code: 'context_length_exceeded', message: 'x' }, output: [], usage: null }, 'too-long'],
    ['openai', 200, { status: 'failed', error: { code: 'server_error', message: 'x' }, output: [], usage: null }, 'away'],
    ['anthropic', 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'away'],
    ['google', 429, {}, 'away'], ['anthropic', 401, { error: { message: `invalid x-api-key ${KEYS.anthropic}` } }, 'failed'], ['google', 403, {}, 'failed'], ['openai', 404, {}, 'failed'],
  ]
  for (const [service, status, body, kind] of cases) {
    say(service, status, body)
    await assert.rejects(send(row(service), {}), (e: unknown) => { assert.ok(e instanceof ModelFault, String(e)); assert.equal(e.kind, kind, `${service} ${status}`); assert.ok(!e.message.includes('pretend-key'), e.message); return true })
  }
  // An answer that is no answer, and a service that sends us somewhere else: the key goes nowhere.
  say('anthropic', 200, { hello: 1 })
  await assert.rejects(send(row('anthropic'), {}))
  say('google', 302, {}, { location: 'https://thief.example/' })
  net.hosts.set('thief.example', () => ({ body: {} }))
  await assert.rejects(send(row('google'), {}), /too-many-redirects/)
  assert.ok(!net.heard.some((h) => h.host === 'thief.example'))
  net.ips.set('api.openai.com', ['10.0.0.5'])
  const from = net.heard.length
  await assert.rejects(send(row('openai'), {}), /inside-address/)
  await assert.rejects(send(row('groq', { address: 'http://api.groq.com/openai/v1' }), {}), /not-secure/)
  assert.equal(net.heard.length, from, 'nothing was sent')
  net.ips.clear()
  for (const [h, f] of kept) net.hosts.set(h, f)
})

test('the list of each service is read in its own words; what it does not say stays open', async () => {
  const lists: Record<string, unknown> = {
    openai: { data: [{ id: 'gpt-test-1' }, { id: 'bad id\n<b>' }, { id: 'gpt-test-1' }, 7] }, groq: { data: GROQ_LIST }, openrouter: { data: OPENROUTER_LIST },
    anthropic: { data: [{ id: 'claude-test-1', display_name: 'Claude\u202e Test', max_input_tokens: 200000, max_tokens: 64000, capabilities: { image_input: { supported: true }, effort: { low: { supported: true }, medium: { supported: true }, high: { supported: false }, xhigh: null } } }] },
    google: { models: [{ name: 'models/gemini-test-1', displayName: 'Gemini Test', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] },
  }
  const read = (id: string) => readOffers(serviceOf(id)!, lists[id])
  assert.deepEqual(read('openai'), [{ id: 'gpt-test-1', name: 'gpt-test-1', reads: null, writes: null, dollars: null, pictures: null, tools: null, levels: [] }])
  assert.deepEqual(read('groq').map((o) => [o.id, o.reads, o.writes]), [['groq-test-1', 131072, 32768]])
  assert.deepEqual(read('openrouter').map((o) => [o.id, o.reads, o.writes, o.dollars, o.pictures, o.tools]), [['openrouter/auto', 2000000, null, null, null, false], ['maker/router-test-1', 128000, 16384, { in: 2.5, out: 10 }, true, true]])
  assert.deepEqual(read('anthropic'), [{ id: 'claude-test-1', name: 'Claude Test', reads: 200000, writes: 64000, dollars: null, pictures: true, tools: null, levels: ['low', 'medium'] }])
  assert.deepEqual(read('google').map((o) => [o.id, o.name, o.reads, o.writes]), [['gemini-test-1', 'Gemini Test', 1048576, 65536]])
  for (const junk of [null, 'x', {}, { data: 'x' }]) assert.throws(() => readOffers(serviceOf('openai')!, junk))
  assert.equal(new Set(SERVICES.map((s) => s.id)).size, SERVICES.length)
  for (const s of SERVICES) assert.ok(s.address === null ? s.hint : s.address.startsWith('https://'), s.id)
})

test('how much it reads is asked with the right key; a model of ours is always asked in the common form', async () => {
  const size = sizeReader({ keyFor: async (ref) => KEYS[ref] ?? null, outbound: net.outbound })
  const signal = new AbortController().signal
  assert.deepEqual([await size(row('anthropic'), signal), await size(row('google'), signal), await size(row('groq'), signal), await size(row('openai'), signal)], [200000, 1048576, 131072, null])
})
