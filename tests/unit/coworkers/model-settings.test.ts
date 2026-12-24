// How each model is asked: only what was set for it is sent, its thinking is never taken for its answer, and it gets
// its earlier thinking back only when its maker says so.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import test, { after, before } from 'node:test'

import { runEngine } from '@/lib/coworkers/engine'
import { mustFold, putAway, talkSize, type Line } from '@/lib/coworkers/fold'
import { openAiStyleCaller } from '@/lib/coworkers/model-client'
import { answerRoom, type ModelAsk, type ModelReply, type ModelRow } from '@/lib/coworkers/model-door'
import { modelSettings, PRESETS, THINK, thinkingRoom, wireSettings, type ModelSettings, type Think } from '@/lib/coworkers/model-settings'

const QWEN = PRESETS['qwen3.8']!
let server: http.Server
let bodies: Array<Record<string, unknown>> = []
let answer = ''
const usage = { prompt_tokens: 7, completion_tokens: 3 }

before(async () => {
  server = http.createServer((q, r) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => { bodies.push(JSON.parse(b) as Record<string, unknown>); r.writeHead(200).end(answer) }) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
})
after(() => server.close())

const row = (settings: ModelSettings): ModelRow => ({ organizationId: '*', id: 'q', name: 'q', remoteModel: 'qwen', address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, keyRef: null, isPrivate: true, workAllowed: false, paidNoTraining: false, contextTokens: 100_000, maxOutput: 20_000, inMicros: BigInt(0), outMicros: BigInt(0), marks: ['tools'], backupId: null, settings })
async function send(settings: ModelSettings, think: Think, message: Record<string, unknown>, streamed = false): Promise<{ body: Record<string, unknown>; reply: ModelReply }> {
  bodies = []
  answer = streamed
    ? [...Object.entries(message).flatMap(([k, v]) => (typeof v === 'string' ? v.split(/(?<= )/).map((part) => ({ choices: [{ delta: { [k]: part } }] })) : [{ choices: [{ delta: { [k]: v } }] }])), { choices: [{ finish_reason: 'stop', delta: {} }] }, { choices: [], usage }].map((x) => `data: ${JSON.stringify(x)}`).join('\n\n') + '\n\ndata: [DONE]\n'
    : JSON.stringify({ choices: [{ finish_reason: 'stop', message }], usage })
  const reply = await openAiStyleCaller({ keyFor: async () => null })(row(settings), { messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'yes', thought: 'an old thought' }, { role: 'user', text: 'go' }], tools: [], maxOutput: 100, think }, new AbortController().signal)
  return { body: bodies[0]!, reply }
}

test('a model with no settings is sent none, so its own defaults count', async () => {
  const { body } = await send({}, 'normal', { content: 'ok' })
  for (const k of ['temperature', 'top_p', 'top_k', 'presence_penalty', 'reasoning_effort', 'chat_template_kwargs', 'enable_thinking']) assert.equal(k in body, false, k)
  assert.equal(JSON.stringify(body).includes('an old thought'), false)
})

test('our Qwen is asked the way its makers say, with and without thinking', async () => {
  const deep = (await send(QWEN, 'deep', { content: 'ok' })).body
  assert.deepEqual([deep.temperature, deep.top_p, deep.top_k, deep.presence_penalty, deep.reasoning_effort, deep.chat_template_kwargs], [1, 0.95, 20, 0, 'xhigh', { enable_thinking: true, preserve_thinking: true }])
  assert.equal((await send(QWEN, 'normal', { content: 'ok' })).body.reasoning_effort, 'medium')
  assert.equal((await send(QWEN, 'light', { content: 'ok' })).body.reasoning_effort, 'low')
  const off = (await send(QWEN, 'off', { content: 'ok' })).body
  assert.deepEqual([off.temperature, off.top_p, off.presence_penalty, off.reasoning_effort, off.chat_template_kwargs], [0.7, 0.8, 1.5, undefined, { enable_thinking: false }])
  for (const think of THINK) assert.notEqual((await send(QWEN, think, { content: 'ok' })).body.temperature, 0, 'never 0: the makers warn of endless repeats')
})

test('thinking is read apart from the answer, whole or in pieces, under both names', async () => {
  for (const streamed of [false, true]) for (const name of ['reasoning_content', 'reasoning']) {
    const { reply, body } = await send(QWEN, 'normal', { [name]: 'first I look at the plot', content: 'The setback is 3 m' }, streamed)
    assert.deepEqual([reply.text, reply.thought, reply.tokensOut], ['The setback is 3 m', 'first I look at the plot', 3])
    assert.equal((body.messages as Array<Record<string, unknown>>)[1]!.reasoning_content, 'an old thought')
  }
  const forgets: ModelSettings = { thinking: { ...QWEN.thinking!, keep: false } }
  const { reply, body } = await send(forgets, 'normal', { reasoning_content: 'secret musing', content: 'ok' })
  assert.equal(reply.thought, undefined)
  assert.equal(JSON.stringify(body).includes('an old thought'), false)
})

test('room for thinking comes on top of the answer, and settings that make no sense are refused', () => {
  const ask = { messages: [{ role: 'user' as const, text: 'hi' }], tools: [], maxOutput: 1000, think: 'normal' as const }
  assert.equal(thinkingRoom(QWEN, 'normal'), 6000)
  assert.equal(thinkingRoom(QWEN, 'off'), 0)
  assert.equal(thinkingRoom({}, 'deep'), 0)
  assert.equal(answerRoom({ maxOutput: 20_000, contextTokens: 100_000 }, { ...ask, maxOutput: 1000 + thinkingRoom(QWEN, 'normal') }), 7000)
  for (const p of Object.values(PRESETS)) assert.ok(modelSettings.safeParse(p).success)
  for (const bad of [{ plain: { temperature: 9 } }, { warm: 1 }, { thinking: { told: 'loud', levels: [], room: 1, keep: true } }, { thinking: { told: 'body', levels: [], room: -1, keep: true } }, []]) assert.equal(modelSettings.safeParse(bad).success, false, JSON.stringify(bad))
  assert.deepEqual(wireSettings({ thinking: { told: 'body', levels: ['on'], room: 0, keep: false } }, 'deep'), { reasoning_effort: 'on', enable_thinking: true, preserve_thinking: false })
  assert.deepEqual(wireSettings({ thinking: { told: 'none', levels: [], room: 0, keep: false } }, 'off'), {}, 'one that always thinks is not told to stop')
})

const said = (text: string, over: Partial<ModelReply> = {}): ModelReply => ({ text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1, ...over })
test('it thinks hard at the start, less in between, and least after an answer that was cut off; the last look is as deep as the job', async () => {
  const asks: Array<{ think?: string; ask: ModelAsk }> = []
  const replies = [
    said('', { finish: 'length' }), // the thinking filled the whole answer
    said('', { toolCalls: [{ id: 'a', name: 'files__make', args: '{}' }], finish: 'tool-calls', thought: 'I should make it' }),
    said('I made the file.'), said('I made the file.'),
  ]
  const r = await runEngine({ instructions: 'x', goal: 'make it', tools: [{ gateName: 'files.make', description: 'd', parameters: { type: 'object' }, risk: 'D' }] }, {
    askModel: async (_k, ask) => { asks.push({ think: ask.think, ask: JSON.parse(JSON.stringify(ask)) as ModelAsk }); return { ok: true, reply: replies[asks.length - 1]!, modelId: 'm', nearLimit: false } },
    act: async (k) => ({ status: 'done', actionId: k, result: { ok: true } }),
  })
  assert.equal(r.state, 'done')
  assert.deepEqual(asks.map((a) => a.think), ['deep', 'light', 'normal', 'light'], 'one step and nothing wrong: a glance')
  assert.ok(asks[2]!.ask.messages.some((m) => m.role === 'assistant' && m.thought === 'I should make it'), 'its thinking goes back to it')
})

test('the last look is deep when something went wrong or the job was long', async () => {
  const last = async (steps: number, fails: boolean): Promise<string | undefined> => {
    const thinks: Array<string | undefined> = []
    await runEngine({ instructions: 'x', goal: 'make them', tools: [{ gateName: 'files.make', description: 'd', parameters: { type: 'object' }, risk: 'D' }] }, {
      askModel: async (k, ask) => { thinks.push(ask.think); const n = Number(/\d+/.exec(k)![0]); return { ok: true, reply: n <= steps && k.startsWith('t') ? said('', { toolCalls: [{ id: 'a', name: 'files__make', args: `{"n":${n}}` }], finish: 'tool-calls' }) : said('Here they are.'), modelId: 'm', nearLimit: false } },
      act: async (k) => (fails ? { status: 'failed', actionId: k, why: 'not-there', said: 'no such file' } as never : { status: 'done', actionId: k, result: { text: `page ${k}` } }),
    })
    return thinks.at(-1)
  }
  assert.deepEqual([await last(2, false), await last(6, false), await last(7, false), await last(2, true)], ['light', 'light', 'deep', 'deep'])
})

test('old thinking goes first when room is short, and never into the short account', () => {
  const turn = (i: number): Line[] => [
    { m: { role: 'assistant', text: `step ${i}`, thought: 'long thought '.repeat(300), toolCalls: [{ id: `c${i}`, name: 'x', args: '{}' }] } },
    { m: { role: 'tool', callId: `c${i}`, text: 'small result' }, step: `t${i}c0`, tool: 'x.y' },
  ]
  const lines = Array.from({ length: 10 }, (_, i) => turn(i)).flat()
  const room = { most: 12_000, fixed: 500 }
  const out = putAway(lines, room, true)
  assert.ok(talkSize(lines) > 9000 && talkSize(out) < 4000, `${talkSize(lines)} → ${talkSize(out)}`)
  assert.equal(out.filter((l) => l.m.role === 'assistant' && l.m.thought).length, 3)
  assert.ok(out.filter((l) => l.m.role === 'tool').every((l) => l.m.text === 'small result'), 'no result was touched')
  assert.equal(mustFold(out, room), false)
})
