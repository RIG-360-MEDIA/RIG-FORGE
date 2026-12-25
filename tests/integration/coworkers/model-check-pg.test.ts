// "Check this model": the real door and the real client against a small pretend model machine that can be broken on purpose.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

import { modelTest } from '../../../lib/coworkers/check-model'
import { CheckRunner } from '../../../lib/coworkers/check-run'
import { Desk } from '../../../lib/coworkers/desk'
import { ModelChecks } from '../../../lib/coworkers/model-checks'
import { openAiStyleCaller, sizeReader } from '../../../lib/coworkers/model-client'
import { asha, boss, connectWorld, must, zoya, type ConnectWorld } from './connect-world'
import { keys, skip } from './harness'

interface Wire { model: string; messages: Array<{ role: string; content: string | Array<{ type: string; text?: string; image_url?: { url: string } }> }>; tools?: unknown[] }
const textOf = (m: Wire['messages'][number]): string => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(' '))
/** A good model, unless a test says otherwise. */
const good = { key: 'right-key', tools: true, reads: 1_000_000, sees: true, words: null as string | null, status: 200, takes: 0, hangs: false, says: null as null | { path: string; body: unknown } }
const m = { ...good, seen: [] as Wire[] }
let asked: string[] = []

let w: ConnectWorld
let checks: ModelChecks
let run: () => Promise<boolean>
const machine = http.createServer((req, res) => {
  if (req.method === 'GET') { asked.push(req.url!); return void res.writeHead(m.says?.path === req.url ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(m.says?.path === req.url ? m.says!.body : { error: 'x' })) }
  const parts: Buffer[] = []
  req.on('data', (c: Buffer) => parts.push(c)).on('end', () => {
    const b = JSON.parse(Buffer.concat(parts).toString()) as Wire
    m.seen.push(b)
    w.clock.ms += m.takes
    if (m.hangs) return
    const say = (status: number, body: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
    if (req.headers.authorization !== `Bearer ${m.key}`) return say(401, { error: 'bad key' })
    if (m.status !== 200) return say(m.status, { error: 'x' })
    const all = b.messages.map(textOf).join('\n').slice(-m.reads)
    const picture = b.messages.some((x) => Array.isArray(x.content) && x.content.some((c) => c.image_url?.url.startsWith('data:image/png;base64,')))
    const text = m.words ?? (picture ? (m.sees ? 'Red.' : 'A cat.') : /gate code/.test(all) ? (/The gate code is (\S+)\./.exec(all)?.[1] ?? 'I do not know') : 'Ready')
    const calls = b.tools && m.tools ? [{ id: 'c1', function: { name: 'get_price', arguments: '{"material":"cement"}' } }] : null
    say(200, { choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { content: calls ? '' : text, tool_calls: calls } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
  })
})
/** The firm's spending limit. Without one no model is asked at all. */
const limit = (micros: number) => w.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") SELECT o, 'firm', '*', $1::bigint FROM unnest(ARRAY['firm-a','firm-b']) o ON CONFLICT ("organizationId","scope","target") DO UPDATE SET "limitMicros" = EXCLUDED."limitMicros"`, micros)
const rows = () => w.q(`SELECT * FROM "CoworkerModel" ORDER BY "organizationId","id"`)
const view = async (id = 'tested') => (await checks.list(boss)).find((x) => x.id === id)!
const words = async (id?: string): Promise<string[]> => (await view(id)).last!.parts.map((p) => `${p.state}: ${p.words}`)

before(async () => {
  if (skip) return
  w = await connectWorld()
  await new Promise<void>((r) => machine.listen(0, '127.0.0.1', r))
  const address = `http://127.0.0.1:${(machine.address() as AddressInfo).port}/v1`
  const add = (id: string, marks: string[], backup: string | null) => w.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","keyRef","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","backupId","enabled") VALUES ('*',$1,$1,$1,$2,'k',true,30000,4000,100,200,$3::text[],$4,true)`, id, address, marks, backup)
  await add('spare', ['tools', 'pictures'], null)
  await add('tested', ['tools', 'pictures'], 'spare')
  await add('bare', [], null)
  checks = new ModelChecks({ db: w.db, now: w.now })
  const call = openAiStyleCaller({ keyFor: async () => 'right-key', againMs: [1, 1, 1] })
  const runner = new CheckRunner({ db: w.db, now: w.now, stillHere: async () => true, does: { model: modelTest({ db: w.db, keys, call, sizeOf: sizeReader({ keyFor: async () => 'right-key' }), queueFor: () => null, now: w.now, oneMs: 700 }) } })
  run = () => runner.runOne('model')
})
after(async () => { if (!skip) { machine.closeAllConnections(); machine.close(); await w.close() } })
beforeEach(async () => { if (!skip) { Object.assign(m, good); m.seen.length = 0; asked = []; await w.q(`DELETE FROM "CoworkerCheck"`); await w.q(`DELETE FROM "CoworkerSwitch"`); await limit(1e9) } })

test('a good model: five small questions, each with its time, and no setting is changed', { skip }, async () => {
  const before = await rows()
  must(await checks.ask(boss, 'tested'))
  assert.equal((await view()).checking, true)
  m.takes = 1500
  assert.equal(await run(), true)
  const v = await view()
  assert.deepEqual([v.checking, v.last!.ok, v.last!.words], [false, true, 'It works.'])
  assert.deepEqual(v.last!.parts.map((p) => [p.name, p.state, p.ms]), [['A short answer', 'good', 1500], ['Using a tool', 'good', 1500], ['Reading a long text', 'good', 1500], ['How much it reads at once', 'not-tried', null], ['Looking at a picture', 'good', 1500]])
  assert.equal(m.seen.length, 4)
  assert.ok(m.seen.every((x) => x.model === 'tested'))
  assert.ok(JSON.stringify(m.seen[2]).length > 30_000, 'the long text is long')
  assert.ok(v.last!.costMicros > 0)
  assert.deepEqual(await rows(), before)
  assert.deepEqual((await new Desk({ db: w.db }).jobs(boss)), [], 'it is no job of a person')
})

test('a wrong key, a model that cannot use tools, a slow one: three different, right sentences', { skip }, async () => {
  m.key = 'another'
  must(await checks.ask(boss, 'tested')); await run()
  assert.deepEqual([(await view()).last!.ok, ...(await words())], [false, 'bad: The key was refused.', ...Array<string>(4).fill('not-tried: Not tried, because the first question already failed.')])
  assert.deepEqual(m.seen.map((x) => x.model), ['tested'], 'its spare was not asked, and the rest not either')
  Object.assign(m, good, { tools: false })
  must(await checks.ask(boss, 'tested')); await run()
  assert.equal((await words())[1], 'bad: It answered in words and did not use the tool. Coworkers cannot work with it.')
  assert.equal((await view()).last!.words, 'It has a problem: using a tool.')
  Object.assign(m, good, { takes: 48_000 })
  must(await checks.ask(boss, 'tested')); await run()
  assert.equal((await words())[0], 'slow: Right, but it took 48 seconds. People would wait long for each step.')
  assert.deepEqual([(await view()).last!.ok, (await view()).last!.words], [true, 'It works, but slowly.'])
})

test('other faults have their own words: reads less than it says, sees nothing, hangs, is down, is not there, says nonsense', { skip }, async () => {
  const first = async (broken: Partial<typeof good>): Promise<string[]> => { Object.assign(m, good, broken); must(await checks.ask(boss, 'tested')); await run(); return words() }
  assert.match((await first({ reads: 4000 }))[2]!, /^bad: It did not find what stands at the start/)
  assert.equal((await first({ sees: false }))[4], 'bad: It did not see what is in the picture.')
  assert.equal((await first({ hangs: true }))[0], 'bad: It did not answer in time.')
  assert.equal((await first({ status: 503 }))[0], 'bad: The service has a fault of its own.')
  assert.equal((await first({ status: 404 }))[0], 'bad: The service does not know this model, or the address is wrong.')
  assert.equal((await first({ status: 429 }))[0], 'bad: The service is busy, or its credit is used up.')
  const odd = await first({ words: 'I am\u200b a teapot' })
  assert.equal(odd[0], 'bad: It answered, but not what was asked.')
  assert.equal((await view()).last!.parts[0]!.said, 'I am a teapot')
  await w.q(`UPDATE "CoworkerModel" SET "address" = 'http://127.0.0.1:9/v1' WHERE "id" = 'bare'`)
  must(await checks.ask(boss, 'bare')); await run()
  assert.equal((await words('bare'))[0], 'bad: Nothing answers at its address.')
})

test('what the list does not mark is not tried and says so; the spending limit and the switch hold here too', { skip }, async () => {
  await w.q(`UPDATE "CoworkerModel" SET "address" = (SELECT "address" FROM "CoworkerModel" WHERE "id" = 'spare') WHERE "id" = 'bare'`)
  must(await checks.ask(boss, 'bare')); await run()
  assert.deepEqual((await words('bare')).map((x) => x.split(':')[0]), ['good', 'not-tried', 'good', 'not-tried', 'not-tried'])
  await limit(0)
  m.seen.length = 0
  must(await checks.ask(boss, 'tested')); await run()
  assert.deepEqual([(await words())[0], m.seen.length, (await view()).last!.ok], ['not-tried: The spending limit is reached, so this was not asked.', 0, false])
  await limit(1e9)
  await w.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','tool','model:tested','boss',now())`)
  must(await checks.ask(boss, 'tested')); await run()
  assert.equal((await words())[0], 'not-tried: This model is switched off for your firm.')
})

test('only an admin, only a model of the list, and one firm never sees the check of another', { skip }, async () => {
  assert.deepEqual(await checks.ask(asha, 'tested'), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await checks.ask(boss, 'nothing'), { ok: false, why: 'not-found' })
  assert.deepEqual(await checks.list(asha), [])
  must(await checks.ask(boss, 'tested')); await run()
  const other = (await checks.list(zoya)).find((x) => x.id === 'tested')!
  assert.equal(other.last, null)
  assert.ok(!JSON.stringify(await checks.list(boss)).includes('127.0.0.1'), 'no address and no name of a key on the page')
})

test('the number in the model list is held against what the machine itself says', { skip }, async () => {
  const [{ contextTokens: n }] = await w.q<{ contextTokens: number }>(`SELECT "contextTokens" FROM "CoworkerModel" WHERE "id" = 'tested'`) as [{ contextTokens: number }]
  const says = async (path: string, body: unknown): Promise<string> => { m.says = { path, body }; must(await checks.ask(boss, 'tested')); await run(); return (await words())[3]! }
  assert.match(await says('/api/ps', { models: [{ name: 'other', context_length: n }, { name: 'tested', context_length: 4096 }] }), /^bad: Its machine is set up to read 4,096, but the model list says .*Forge uses the smaller number/)
  assert.deepEqual([(await view()).last!.ok, (await view()).last!.words], [false, 'It has a problem: how much it reads at once.'])
  assert.equal(await says('/v1/models', { data: [{ id: 'tested', max_model_len: n }] }), 'good: Right.')
  assert.match(await says('/props', { default_generation_settings: { n_ctx: n * 2 } }), /^good: Right\. Its machine could read more/)
  assert.match(await says('/v1/models', { data: [{ id: 'other', max_model_len: 4096 }] }), /^not-tried: Its machine does not say/)
  assert.ok(asked.length > 0)
})
