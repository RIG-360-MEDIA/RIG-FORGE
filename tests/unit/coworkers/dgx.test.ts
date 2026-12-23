// Our own model on the DGX, played by a small server: it is off, it sends broken details, it answers in words instead of
// using the tool, its answer is cut off. And the rules of that machine: what it may be sent, how often, how many at once.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import test, { after, before } from 'node:test'

import { runEngine, type EngineResult } from '@/lib/coworkers/engine'
import { mayAskAgain, openAiStyleCaller } from '@/lib/coworkers/model-client'
import { ModelFault, type ModelReply, type ModelRow } from '@/lib/coworkers/model-door'
import { clockWords, hoursSchema, offNow, opensAt } from '@/lib/coworkers/model-hours'
import { PRESETS, THINK, thinkingRoom, wireSettings } from '@/lib/coworkers/model-settings'
import { DGX_KEY, dgxModel, qwenModel } from '@/lib/coworkers/own-model'
import { machineLines } from '@/lib/coworkers/queue'

type Body = Record<string, unknown> & { messages: Array<{ role: string; content: unknown }>; max_tokens: number }
type Answer = { status?: number; body?: unknown; hang?: boolean; drop?: boolean }
let server: http.Server
let bodies: Body[] = []
let keys: Array<string | undefined> = []
let answers: Answer[] = []
let open = 0
let mostOpen = 0
let slowMs = 0

const usage = { prompt_tokens: 50, completion_tokens: 9 }
const says = (message: Record<string, unknown>, finish = 'stop'): Answer => ({ body: { choices: [{ finish_reason: finish, message }], usage } })
const calls = (name: string, args: string): Answer => says({ content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: args } }] }, 'tool_calls')

before(async () => {
  server = http.createServer((q, r) => {
    let b = ''
    q.on('data', (c) => (b += c))
    q.on('end', () => {
      bodies.push(JSON.parse(b) as Body); keys.push(q.headers.authorization)
      open += 1; mostOpen = Math.max(mostOpen, open)
      const a = answers.length > 1 ? answers.shift()! : answers[0]!
      setTimeout(() => {
        open -= 1
        if (a.drop) return void q.socket.destroy()
        r.writeHead(a.status ?? 200).end(JSON.stringify(a.body ?? {}))
      }, slowMs)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
})
after(() => server.close())
const fresh = (...a: Answer[]): void => { bodies = []; keys = []; answers = a; open = 0; mostOpen = 0; slowMs = 0 }

const ENV = (): Record<string, string> => ({ DGX_BASE_URL: `http://localhost:${(server.address() as AddressInfo).port}/v1`, DGX_MODEL: 'muse-glimmer-1.5-30b', DGX_API_KEY: 'made-up-key' })
function model(over: Partial<ModelRow> = {}): ModelRow {
  const m = dgxModel(ENV())
  assert.ok(m.ok)
  return { ...m.model, ...over }
}
/** 9 pm in India: on. */
const ON = Date.UTC(2026, 11, 23, 15, 30)
const caller = openAiStyleCaller({ keyFor: async (ref) => (ref === DGX_KEY ? 'made-up-key' : null), againMs: [1, 2, 4], now: () => ON })
type Call = Parameters<typeof caller>[1]
const ask = (over: Partial<Call> = {}): Call => ({ messages: [{ role: 'user', text: 'hello' }], tools: [], maxOutput: 5000, think: 'normal', ...over })
const go = (a: Call = ask(), m = model()): Promise<ModelReply> => caller(m, a, new AbortController().signal)
const fault = async (p: Promise<unknown>): Promise<ModelFault> => { try { await p } catch (e) { assert.ok(e instanceof ModelFault, String(e)); return e } throw new Error('it should have failed') }

test('it is asked by the rules of the machine: always one of its three levels, and nothing it does not hold to', async () => {
  const tools = [{ name: 'files__list', description: 'd', parameters: { type: 'object', properties: {} } }]
  const levels = []
  for (const think of THINK) { fresh(says({ content: 'ok' })); await go(ask({ think, tools })); levels.push(bodies[0]!.reasoning_effort) }
  assert.deepEqual(levels, ['low', 'low', 'medium', 'high'], '"none" is an error there')
  for (const k of ['temperature', 'top_p', 'tool_choice', 'response_format', 'chat_template_kwargs']) assert.equal(k in bodies[0]!, false, k)
  assert.equal(keys[0], 'Bearer made-up-key')
  assert.equal(JSON.stringify(bodies).includes('made-up-key'), false, 'the key goes in the head of the request only')
  const s = PRESETS['muse-glimmer-1.5']!
  for (const think of THINK) { assert.ok(thinkingRoom(s, think) >= 4000, think); assert.notEqual(JSON.stringify(wireSettings(s, think)).includes('none'), true) }
  assert.ok(thinkingRoom(s, 'deep') > thinkingRoom(s, 'normal'), 'hard thinking gets more room')
})

test('what it thought is never part of the answer', async () => {
  fresh(says({ content: 'The plot is 200 m2.', reasoning: 'let me see, the secret musing' }))
  const r = await go()
  assert.equal(r.text, 'The plot is 200 m2.')
  assert.equal(JSON.stringify(r).includes('musing'), false)
})

test('off: it is asked again three times, then the job is told to wait, and no other service is asked', async () => {
  const dead = model({ address: 'http://127.0.0.1:9/v1' })
  const began = Date.now()
  assert.equal((await fault(go(ask(), dead))).kind, 'away')
  assert.ok(Date.now() - began < 5000)
  for (const status of [503, 502, 500, 429]) {
    fresh({ status })
    const f = await fault(go())
    assert.deepEqual([f.kind, bodies.length], ['away', 4], String(status))
  }
  fresh({ drop: true }, { status: 503 }, says({ content: 'back' }))
  assert.equal((await go()).text, 'back', 'it comes back in between')
  assert.equal(bodies.length, 3)
  assert.equal(model().backupId, null)
})

test('what will never work is asked once: a bad request, a wrong key', async () => {
  for (const status of [400, 401, 403, 404]) {
    fresh({ status })
    const f = await fault(go())
    assert.deepEqual([f.kind, bodies.length], ['failed', 1], String(status))
  }
})

test('at a time of day when it is off, nobody knocks four times', async () => {
  fresh({ status: 503 })
  const noon = openAiStyleCaller({ keyFor: async () => 'k', againMs: [1, 2, 4], now: () => Date.UTC(2026, 11, 23, 6, 30) })
  assert.equal((await fault(noon(model(), ask(), new AbortController().signal))).kind, 'away')
  assert.equal(bodies.length, 1)
})

test('Stop ends the waiting between two tries', async () => {
  fresh({ status: 503 })
  const slow = openAiStyleCaller({ keyFor: async () => 'k', againMs: [60_000], now: () => ON })
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 50)
  const began = Date.now()
  await fault(slow(model(), ask(), stop.signal))
  assert.ok(Date.now() - began < 5000)
  assert.equal(bodies.length, 1)
})

test('an outside service that charges is not asked twice after a fault in which it may have done the work', () => {
  const said = (status: number): ModelFault => new ModelFault('away', `model service answered ${status}`, true)
  assert.deepEqual([500, 502, 429, 503].map((s) => mayAskAgain(said(s), { isPrivate: false })), [false, false, true, true])
  assert.deepEqual([500, 502, 429, 503].map((s) => mayAskAgain(said(s), { isPrivate: true })), [true, true, true, true])
  assert.equal(mayAskAgain(new ModelFault('away', 'the answer broke off', true), { isPrivate: false }), false)
  assert.equal(mayAskAgain(new ModelFault('failed', 'model service answered 400'), { isPrivate: true }), false)
})

test('cut off with nothing said: once more with twice the room, never a third time, and both are counted', async () => {
  fresh(says({ content: '', reasoning: 'long thinking' }, 'length'), says({ content: 'the answer' }))
  const r = await go()
  assert.deepEqual([r.text, bodies.map((b) => b.max_tokens), r.tokensIn, r.tokensOut], ['the answer', [5000, 10_000], 100, 18])
  fresh(says({ content: '' }, 'length'))
  const still = await go()
  assert.deepEqual([still.text, still.finish, bodies.length], ['', 'length', 2])
  fresh(says({ content: '' }, 'stop'), says({ content: 'here' }))
  assert.equal((await go()).text, 'here', 'empty without a reason too')
  fresh(says({ content: 'half an ans' }, 'length'))
  assert.deepEqual([(await go()).text, bodies.length], ['half an ans', 1], 'a half answer goes to the engine, which asks for the rest')
  fresh(says({ content: '' }, 'length'))
  await go(ask({ maxOutput: 60_000 }))
  assert.ok(bodies.every((b) => b.max_tokens <= 64_000 - 50), 'never more than it can hold')
})

const TOOL = { gateName: 'files.make', description: 'Makes a file', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, risk: 'D' as const }
async function job(...a: Answer[]): Promise<{ r: EngineResult; made: unknown[] }> {
  fresh(...a)
  const made: unknown[] = []
  const r = await runEngine({ instructions: 'x', goal: 'make plan.txt', tools: [TOOL] }, {
    askModel: async (_k, q) => ({ ok: true, reply: await go({ ...q, tools: q.tools ?? [], think: q.think ?? 'normal', maxOutput: 5000 }), modelId: 'dgx', nearLimit: false }),
    act: async (k, _tool, _action, args) => { made.push(args); return { status: 'done', actionId: k, result: { ok: true } } },
  })
  return { r, made }
}
const told = (n: number): string => JSON.stringify(bodies[n]!.messages.at(-1))

test('broken details: the tool is not used, the model reads what is wrong and does it right', async () => {
  const { r, made } = await job(calls('files__make', '{"name": "plan.txt'), calls('files__make', '{"name":"plan.txt"}'), says({ content: 'I made plan.txt.' }))
  assert.equal(r.state, 'done')
  assert.deepEqual(made, [{ name: 'plan.txt' }])
  assert.match(JSON.stringify(bodies[1]!.messages), /not valid JSON/)
})

test('it says it did the work but never used the tool: it is told so and does it', async () => {
  const { r, made } = await job(says({ content: 'I have made the file plan.txt.' }), calls('files__make', '{"name":"plan.txt"}'), says({ content: 'I made plan.txt.' }))
  assert.equal(r.state, 'done')
  assert.deepEqual(made, [{ name: 'plan.txt' }])
  assert.ok(told(1).length > 20)
})

test('the part that never changes stands first and is the same in every request of a job', async () => {
  await job(calls('files__make', '{"name":"plan.txt"}'), says({ content: 'I made plan.txt.' }))
  assert.ok(bodies.length >= 2)
  for (const b of bodies) {
    assert.deepEqual(b.messages[0], bodies[0]!.messages[0])
    assert.equal(JSON.stringify(b.tools), JSON.stringify(bodies[0]!.tools))
  }
})

test('never more than eight at once, the others stand in line', async () => {
  fresh(says({ content: 'ok' }))
  slowMs = 40
  const lineOf = machineLines(2)
  const m = model()
  const twin = { ...m, id: 'twin' }
  await Promise.all(Array.from({ length: 30 }, (_, i) => lineOf(i % 2 ? m : twin)!.run({ kind: 'coworker', orgId: `o${i % 3}`, userId: 'u' }, new AbortController().signal, () => go(ask(), m))))
  assert.equal(bodies.length, 30)
  assert.equal(mostOpen, 8)
  assert.equal(lineOf({ ...m, isPrivate: false }), null)
})

test('its hours: over midnight, in Indian time', () => {
  const h = PRESETS['muse-glimmer-1.5']!.hours!
  const at = (hh: number, mm: number): Date => new Date(Date.UTC(2026, 11, 23, hh, mm) - 330 * 60_000)
  for (const [hh, mm] of [[18, 7], [23, 59], [0, 0], [3, 0], [8, 54]] as const) assert.equal(opensAt(h, at(hh, mm)), null, `${hh}:${mm} is on`)
  for (const [hh, mm] of [[8, 55], [12, 0], [18, 6]] as const) assert.equal(opensAt(h, at(hh, mm))!.toISOString(), at(18, 7).toISOString(), `${hh}:${mm}`)
  const day = { from: '09:00', to: '17:00' }
  assert.equal(opensAt(day, at(12, 0)), null)
  assert.equal(opensAt(day, at(18, 0))!.getTime(), at(9, 0).getTime() + 86_400_000)
  assert.deepEqual(['00:05', '12:00', '18:07', '08:55'].map(clockWords), ['12:05 am', '12:00 pm', '6:07 pm', '8:55 am'])
  assert.match(offNow('Muse Glimmer', h), /on from 6:07 pm to 8:55 am, and this job goes on by itself/)
  for (const bad of [{ from: '24:00', to: '08:00' }, { from: '08:00', to: '08:00' }, { from: '8:00', to: '09:00' }]) assert.equal(hoursSchema.safeParse(bad).success, false)
})

test('the settings of this computer: what is missing is named, a key never', () => {
  assert.deepEqual(dgxModel({}), { ok: false, why: 'not set: DGX_BASE_URL, DGX_MODEL, DGX_API_KEY' })
  assert.deepEqual(dgxModel({ ...ENV(), DGX_API_KEY: ' ' }), { ok: false, why: 'not set: DGX_API_KEY' })
  for (const bad of ['nonsense', 'ftp://x/v1', 'http://me:pw@x/v1', 'http://x/v1?key=1']) assert.equal(dgxModel({ ...ENV(), DGX_BASE_URL: bad }).ok, false, bad)
  const m = model()
  assert.equal(new URL(m.address).hostname, '127.0.0.1')
  assert.deepEqual([m.isPrivate, m.keyRef, m.settings.atOnce, m.remoteModel], [true, 'dgx', 8, 'muse-glimmer-1.5-30b'])
  assert.equal(JSON.stringify(m, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)).includes('made-up-key'), false)
})

test('the model for the daytime: no key, one question at a time, and no thinking asked of it', () => {
  const m = qwenModel({ QWEN_BASE_URL: 'http://localhost:18465/v1/', QWEN_MODEL: ' qwen3.8-27b-q4_k_m ' })
  assert.ok(m.ok)
  assert.deepEqual([m.model.address, m.model.remoteModel, m.model.keyRef, m.model.isPrivate, m.model.settings.atOnce, m.model.settings.thinking], ['http://127.0.0.1:18465/v1', 'qwen3.8-27b-q4_k_m', null, true, 1, undefined])
  assert.ok(m.model.settings.plain?.temperature, 'its own warmth, never zero')
  assert.deepEqual(qwenModel({ QWEN_BASE_URL: 'http://x/v1' }), { ok: false, why: 'not set: QWEN_MODEL' })
  for (const bad of ['nonsense', 'ftp://x/v1', 'http://me:pw@x/v1', 'http://x/v1?key=1']) assert.equal(qwenModel({ QWEN_BASE_URL: bad, QWEN_MODEL: 'q' }).ok, false, bad)
})
