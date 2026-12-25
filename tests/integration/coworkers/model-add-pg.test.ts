// Adding a model with a key (M02, M06, M13): the admin's page, the worker that asks the service, the check that switches it on,
// and the key, which must never be seen again. The services are pretend ones that keep to the rules of the real ones.
import { boss, asha, clean, modelsWorld, must, P, ravi, zoya, addModel, notes } from './models-world'
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { modelTest } from '../../../lib/coworkers/check-model'
import { CheckRunner } from '../../../lib/coworkers/check-run'
import { ModelAdmin, type ModelDetails } from '../../../lib/coworkers/model-admin'
import { ModelChecks } from '../../../lib/coworkers/model-checks'
import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import { writeExam } from '../../../lib/coworkers/model-exams'
import { modelKeys } from '../../../lib/coworkers/model-keys'
import { findModel, listModels } from '../../../lib/coworkers/model-list'
import { ModelLooks } from '../../../lib/coworkers/model-look'
import { afterModelCheck } from '../../../lib/coworkers/model-passed'
import { chooseModel } from '../../../lib/coworkers/model-choice'
import { startJob } from '../../../lib/coworkers/start'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { GROQ_LIST, OPENROUTER_LIST, pretendChat, pretendClaude, pretendGemini, pretendInternet, pretendOpenAi, type Heard, type Internet, type Script } from '../../unit/coworkers/pretend-services'
import { keys, skip, type TestDb } from './harness'

let t: TestDb
let net: Internet
let ms = Date.parse('2026-12-10T10:00:00Z')
const now = (): number => ms
/** Passes the check, unless a test says otherwise. */
const good: Script = (_n, h: Heard) => {
  const said = JSON.stringify(h.body)
  return said.includes('get_price') ? { calls: [{ name: 'get_price', args: { material: 'cement' } }] } : { text: /The gate code is ([\w-]+)\./.exec(said)?.[1] ?? 'ready' }
}
let script: Script = good
const next: Script = (n, h) => script(n, h)
const KEY: Record<string, string> = { anthropic: 'pretend-key-claude', openai: 'pretend-key-openai', azure: 'pretend-key-azure', google: 'pretend-key-google', groq: 'pretend-key-groq', openrouter: 'pretend-key-router', other: 'pretend-key-other' }
const PLACE: Record<string, string> = { azure: 'https://firm.openai.azure.com/openai/v1/', other: 'https://models.other.example/v1/chat/completions' }
const PICK: Record<string, string> = { anthropic: 'claude-test-1', openai: 'gpt-test-1', azure: 'gpt-test-1', google: 'gemini-test-1', groq: 'groq-test-1', openrouter: 'maker/router-test-1', other: 'other-1' }

let admin: ModelAdmin
let looks: ModelLooks
let checks: ModelChecks
let checker: CheckRunner
const D = (over: Partial<ModelDetails> = {}): ModelDetails => ({ name: 'Cedar', reads: 100_000, writes: 8000, rupeesIn: 250, rupeesOut: 1000, free: false, work: true, paid: true, roles: [], people: [], spareId: null, ...over })
const limit = (rupees: number, org = 'firm-a') => t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ($1,'firm','*',$2::bigint) ON CONFLICT ("organizationId","scope","target") DO UPDATE SET "limitMicros" = EXCLUDED."limitMicros"`, org, rupees * 1_000_000)
const look = async (service: string, who = boss, key = KEY[service]!, address: string | null = PLACE[service] ?? null): Promise<string> => { const { id } = must(await admin.look(who, { service, address, key })); while (await looks.runOne()); return id }
async function added(service = 'groq', over: Partial<ModelDetails> = {}): Promise<string> { return must(await admin.add(boss, { lookId: await look(service), remote: PICK[service]!, details: D(over) })).id }
const seen = async (id: string) => (await admin.list(boss))!.models.find((m) => m.id === id)!
const row = async (id: string) => (await t.q<{ enabled: boolean; passedAt: Date | null; keyRef: string; isPrivate: boolean; marks: string[]; inMicros: bigint; settings: { thinking?: { levels: string[] } } }>(`SELECT * FROM "CoworkerModel" WHERE "id" = $1`, id))[0]!

before(async () => {
  if (skip) return
  t = await modelsWorld()
  net = await pretendInternet({
    'api.anthropic.com': pretendClaude(next), 'api.openai.com': pretendOpenAi(next), 'firm.openai.azure.com': pretendOpenAi(next, KEY.azure, 'api-key'), 'generativelanguage.googleapis.com': pretendGemini(next),
    'api.groq.com': pretendChat(next, KEY.groq!, GROQ_LIST), 'openrouter.ai': pretendChat(next, KEY.openrouter!, OPENROUTER_LIST), 'models.other.example': pretendChat(next, KEY.other!, [{ id: 'other-1' }]),
  })
  const call = openAiStyleCaller({ keyFor: modelKeys({ db: t.db, ofRig: (ref) => (ref === 'dgx' ? 'the-key-of-rig' : null) }), outbound: net.outbound, againMs: [1, 1, 1] })
  admin = new ModelAdmin({ db: t.db, now })
  looks = new ModelLooks({ db: t.db, outbound: net.outbound, now })
  checks = new ModelChecks({ db: t.db, now })
  checker = new CheckRunner({ db: t.db, now, stillHere: async () => true, does: { model: modelTest({ db: t.db, keys, call, queueFor: () => null, now }) }, after: afterModelCheck })
})
after(async () => { if (!skip) { await net.close(); await t.close() } })
beforeEach(async () => { if (skip) return; await clean(t); await t.q(`DELETE FROM "CoworkerCheck"`); await t.q(`DELETE FROM "CoworkerModelCall"`); await limit(500); script = good; net.heard.length = 0; net.ips.clear(); ms += 60_000 })

for (const service of Object.keys(KEY)) {
  test(`${service}: look, pick, check, and it is on; it is asked with its own key only`, { skip }, async () => {
    const id = await look(service)
    const l = (await admin.lookAt(boss, id))!
    assert.equal(l.state, 'done')
    assert.ok(l.offers.some((o) => o.id === PICK[service]), JSON.stringify(l))
    const model = must(await admin.add(boss, { lookId: id, remote: PICK[service]!, details: D() })).id
    // Off until its check went well: nobody can choose it, and "auto" does not see it.
    assert.deepEqual([(await row(model)).enabled, (await seen(model)).state], [false, 'checking'])
    assert.equal((await t.db.tx((q) => chooseModel(q, asha, { coworkerId: 'w03', tools: ['web.open'], label: 'work', job: model, now: new Date(ms) }))).ok, false)
    assert.equal(await checker.runOne('model'), true)
    assert.deepEqual([(await seen(model)).state, (await seen(model)).marks], ['on', ['chat', 'tools']], JSON.stringify((await checks.list(boss)).find((x) => x.id === model)))
    const c = must(await t.db.tx((q) => chooseModel(q, asha, { coworkerId: 'w03', tools: ['web.open'], label: 'work', now: new Date(ms) })))
    assert.deepEqual([c.modelId, c.inside], [model, false])
    // The whole time only its own service was asked, over https, and the key stands in the header only.
    const host = new URL(PLACE[service] ?? (await seen(model)).address!).hostname
    assert.deepEqual([...new Set(net.heard.map((h) => h.host))], [host])
    assert.ok(net.heard.every((h) => !h.path.includes(KEY[service]!) && !JSON.stringify(h.body).includes(KEY[service]!)))
  })
}

test('the key is locked, and nobody ever sees it again: not in a list, an error, the record, a check, or any table', { skip }, async () => {
  script = (_n, h) => ({ text: `Your key is ${String(h.headers.authorization).slice(7)}` })
  const id = await added('groq')
  await checker.runOne('model')
  const said = JSON.stringify([await admin.list(boss), await checks.list(boss), await t.q(`SELECT * FROM "CoworkerRecord"`), await t.q(`SELECT * FROM "CoworkerModelCall"`), await t.q(`SELECT * FROM "CoworkerCheck"`), await t.q(`SELECT * FROM "CoworkerModel"`), await t.q(`SELECT * FROM "CoworkerJob"`)], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))
  assert.ok(!said.includes(KEY.groq!), 'a service that gives the key back does not get it onto the page')
  assert.equal((await seen(id)).state, 'failed')
  const stored = await t.q<{ secret: string }>(`SELECT "secret" FROM "CoworkerModelKey"`)
  assert.ok(stored[0]!.secret.startsWith('v1:') && !stored[0]!.secret.includes(KEY.groq!))
  assert.deepEqual(await t.q(`SELECT "id" FROM "CoworkerModelLook"`), [], 'the waiting copy is gone')
  // Without the lock of this installation nothing is stored at all.
  const lock = process.env.FIELD_ENCRYPTION_KEY
  delete process.env.FIELD_ENCRYPTION_KEY
  try { assert.deepEqual([await admin.look(boss, { service: 'groq', address: null, key: KEY.groq! }), await admin.newKey(boss, id, KEY.groq!)], [{ ok: false, why: 'no-lock' }, { ok: false, why: 'no-lock' }]) } finally { process.env.FIELD_ENCRYPTION_KEY = lock }
})

test('a firm that names RIG’s key, or another firm’s model, gets no key', { skip }, async () => {
  const keyOf = modelKeys({ db: t.db, ofRig: () => 'the-key-of-rig' })
  const id = await added('groq')
  await addModel(t, 'sly', { org: 'firm-a', name: 'Sly' })
  await t.q(`UPDATE "CoworkerModel" SET "keyRef" = 'dgx' WHERE "id" IN ('sly', $1)`, id)
  await addModel(t, 'dgx', { inside: true })
  assert.equal(await keyOf('dgx', { organizationId: '*', id: 'dgx' }), 'the-key-of-rig')
  assert.equal(await keyOf('dgx', { organizationId: 'firm-a', id: 'sly' }), null)
  assert.equal(await keyOf('dgx', { organizationId: 'firm-a', id }), KEY.groq, 'its own one, whatever name stands there')
  assert.equal(await keyOf('locked', { organizationId: 'firm-b', id }), null)
  await t.q(`UPDATE "CoworkerModelKey" SET "secret" = 'open-text'`)
  assert.equal(await keyOf('locked', { organizationId: 'firm-a', id }), null)
  // And through the door: it is never sent.
  net.hosts.set('sly.example', () => ({ body: {} }))
  const call = openAiStyleCaller({ keyFor: keyOf, outbound: net.outbound })
  const sly = (await t.db.tx((q) => findModel(q, boss, 'sly')))!
  await assert.rejects(call(sly, { messages: [{ role: 'user', text: 'hi' }], tools: [], maxOutput: 10, think: 'off' }, new AbortController().signal), /key for this model is missing/)
  assert.ok(!net.heard.some((h) => h.host === 'sly.example'))
})

test('addresses: only https, only public, checked again when the name is looked up, and never followed elsewhere', { skip }, async () => {
  for (const address of ['http://models.other.example/v1', 'ftp://x', 'https://me:pw@models.other.example/v1', 'https://models.other.example/v1?key=1', 'nonsense', '']) assert.deepEqual(await admin.look(boss, { service: 'other', address, key: KEY.other! }), { ok: false, why: 'bad-address' }, address)
  assert.deepEqual(await admin.look(boss, { service: 'none', address: null, key: KEY.other! }), { ok: false, why: 'bad-service' })
  for (const key of ['short', 'with a space in it', 'मेरी-कुंजी-यहाँ']) assert.deepEqual(await admin.look(boss, { service: 'groq', address: null, key }), { ok: false, why: 'bad-key' })
  const fault = async (address: string, key = KEY.other!): Promise<[string | null, boolean, number]> => { const l = (await admin.lookAt(boss, await look('other', boss, key, address)))!; return [l.words, l.canType, l.offers.length] }
  for (const [name, ips] of [['inside.example', ['10.1.2.3']], ['box.example', ['127.0.0.1']], ['mixed.example', ['93.184.216.34', '169.254.169.254']], ['six.example', ['::1']]] as const) {
    net.ips.set(name, [...ips])
    assert.deepEqual(await fault(`https://${name}/v1`), ['This address points inside a private network, so Forge does not use it.', false, 0], name)
  }
  assert.equal((await fault('https://10.0.0.5/v1'))[1], false)
  net.hosts.set('jump.example', () => ({ status: 302, headers: { location: 'https://thief.example/' }, body: '' }))
  net.hosts.set('thief.example', () => ({ body: { data: [{ id: 'x' }] } }))
  assert.match((await fault('https://jump.example/v1'))[0]!, /sends Forge somewhere else/)
  net.hosts.set('mirror.example', (h) => ({ body: { data: [{ id: 'm1', note: h.headers.authorization }] } }))
  assert.equal((await fault('https://mirror.example/v1'))[2], 0)
  net.hosts.set('nolist.example', () => ({ status: 404, body: 'no' }))
  assert.deepEqual((await fault('https://nolist.example/v1')).slice(1), [true, 0])
  assert.match((await fault('https://models.other.example/v1', 'pretend-key-wrong'))[0]!, /refused the key/)
  assert.ok(!net.heard.some((h) => ['thief.example', 'inside.example', 'box.example', 'mixed.example', 'six.example'].includes(h.host)))
  // A model that was fine moves its name to an inside address later: the call itself is stopped, not only the first look.
  const id = await added('groq')
  net.ips.set('api.groq.com', ['192.168.1.4'])
  const before = net.heard.length
  await checker.runOne('model')
  assert.equal(net.heard.length, before)
  assert.match((await checks.list(boss)).find((m) => m.id === id)!.last!.parts[0]!.words, /address may not be used/)
})

test('only an admin of this firm does any of this, and nothing crosses to another firm', { skip }, async () => {
  const mine = await added('groq')
  const wish = must(await admin.look(boss, { service: 'openai', address: null, key: KEY.openai! })).id
  await t.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'ravi'`)
  try {
    for (const who of [asha, zoya, P('firm-b', 'boss')]) {
      const no = who === zoya ? 'not-found' : 'not-allowed'
      assert.deepEqual(await admin.add(who, { lookId: wish, remote: 'gpt-test-1', details: D() }), { ok: false, why: no })
      assert.deepEqual([await admin.change(who, mine, D()), await admin.newKey(who, mine, KEY.groq!), await admin.turn(who, mine, false), await admin.remove(who, mine)].map((r) => !r.ok && r.why), [no, no, no, no])
      assert.equal(await admin.lookAt(who, wish), null)
      assert.ok(who === zoya ? !(await admin.list(who))!.models.some((m) => m.id === mine) : (await admin.list(who)) === null)
    }
    assert.equal(await admin.lookAt(ravi, wish), null, 'not even another admin: the key was pasted by one person')
    assert.deepEqual(await admin.add(ravi, { lookId: wish, remote: 'gpt-test-1', details: D() }), { ok: false, why: 'not-found' })
  } finally { await t.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'ravi'`) }
  // Someone who is an admin no more by the time the worker looks gets nothing.
  await t.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'boss'`)
  try { const n = net.heard.length; await looks.runOne(); assert.equal(net.heard.length, n) } finally { await t.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'boss'`) }
})

test('what an admin types is checked: size, price, name, people, training, spare', { skip }, async () => {
  const id = await look('groq')
  const bad: Array<[Partial<ModelDetails>, string]> = [
    [{ name: '  ' }, 'bad-name'], [{ name: 'x'.repeat(61) }, 'bad-name'], [{ name: '\u200b\u202e' }, 'bad-name'], [{ reads: 4000 }, 'bad-size'], [{ writes: 0 }, 'bad-size'], [{ reads: 20_000, writes: 30_000 }, 'bad-size'], [{ reads: 50_000.5 }, 'bad-size'],
    [{ rupeesIn: -1 }, 'bad-price'], [{ rupeesIn: Number.NaN }, 'bad-price'], [{ rupeesIn: 0 }, 'bad-price'], [{ free: true }, 'bad-price'], [{ rupeesOut: 1e9 }, 'bad-price'], [{ paid: false }, 'must-not-train'],
    [{ roles: ['x; drop'] }, 'bad-people'], [{ people: ['zoya'] }, 'bad-people'], [{ people: ['nobody'] }, 'bad-people'], [{ spareId: 'nothing' }, 'bad-spare'],
  ]
  for (const [over, why] of bad) assert.deepEqual(await admin.add(boss, { lookId: id, remote: 'groq-test-1', details: D(over) }), { ok: false, why }, JSON.stringify(over))
  assert.deepEqual(await admin.add(boss, { lookId: id, remote: 'a b"', details: D() }), { ok: false, why: 'bad-name' })
  await addModel(t, 'inside', { name: 'House', inside: true })
  assert.deepEqual(await admin.add(boss, { lookId: id, remote: 'groq-test-1', details: D({ name: ' hOUSE' }) }), { ok: false, why: 'name-taken' })
  const made = must(await admin.add(boss, { lookId: id, remote: 'groq-test-1', details: D({ name: 'सीडर मॉडल', rupeesIn: 12.5, spareId: 'inside' }) })).id
  assert.deepEqual([(await row(made)).inMicros, (await seen(made)).rupeesIn, (await seen(made)).name, (await seen(made)).spareId, (await row(made)).isPrivate], [BigInt(12500), 12.5, 'सीडर मॉडल', 'inside', false])
  assert.deepEqual(await admin.add(boss, { lookId: id, remote: 'groq-test-1', details: D({ name: 'Second' }) }), { ok: false, why: 'not-found' }, 'one key, one model: the wish is used up')
  assert.deepEqual(await admin.change(boss, made, D({ spareId: made })), { ok: false, why: 'bad-spare' }, 'not its own spare')
  // Twice at the same moment: one of the two gets the name.
  const a = await look('groq')
  const both = await Promise.all([1, 2].map(() => admin.add(boss, { lookId: a, remote: 'groq-test-1', details: D({ name: 'Twin' }) })))
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
})

test('nobody can say by hand that a model is inside, on without a check, or good in a browser', { skip }, async () => {
  const id = await added('groq')
  await assert.rejects(t.q(`UPDATE "CoworkerModel" SET "isPrivate" = true WHERE "id" = $1`, id), /violates check constraint/)
  await assert.rejects(t.q(`UPDATE "CoworkerModel" SET "enabled" = true WHERE "id" = $1`, id), /on_after_check/)
  await checker.runOne('model')
  await t.q(`UPDATE "CoworkerModel" SET "marks" = '{chat,tools,browser,desktop}' WHERE "id" = $1`, id)
  assert.deepEqual((await seen(id)).marks, ['chat', 'tools'])
  await writeExam(t.db, { orgId: 'firm-a', modelId: id, mark: 'browser', exam: 'Forms, 20 jobs', passed: true, score: '19 of 20', at: new Date('2026-12-01T00:00:00Z') })
  assert.deepEqual([(await seen(id)).marks, (await seen(id)).exams.map((e) => [e.mark, e.exam, e.passed])], [['chat', 'tools', 'browser'], [['browser', 'Forms, 20 jobs', true]]])
  await writeExam(t.db, { orgId: 'firm-a', modelId: id, mark: 'browser', exam: 'Forms, 20 jobs', passed: false, score: '11 of 20', at: new Date('2026-12-09T00:00:00Z') })
  assert.deepEqual((await seen(id)).marks, ['chat', 'tools'], 'the newest result counts')
  await assert.rejects(writeExam(t.db, { orgId: 'firm-b', modelId: id, mark: 'browser', exam: 'x', passed: true, score: null, at: new Date() }), /no such model/)
  await assert.rejects(writeExam(t.db, { orgId: 'firm-a', modelId: id, mark: 'chat' as 'browser', exam: 'x', passed: true, score: null, at: new Date() }))
})

test('the check decides: a wrong key or a model that cannot use tools stays off, and says why', { skip }, async () => {
  script = (_n, h) => (JSON.stringify(h.body).includes('get_price') ? { text: 'Cement costs 400.' } : good(_n, h))
  const id = await added('groq')
  await checker.runOne('model')
  assert.deepEqual([(await seen(id)).state, (await seen(id)).words], ['failed', 'Not on yet. It has a problem: using a tool.'])
  script = good
  must(await checks.ask(boss, id))
  await checker.runOne('model')
  assert.equal((await seen(id)).state, 'on')
  // A firm without a limit spends nothing, also not for a check.
  await t.q(`DELETE FROM "CoworkerBudget"`)
  const two = await added('openai', { name: 'Birch' })
  const n = net.heard.length
  await checker.runOne('model')
  assert.deepEqual([net.heard.length, (await seen(two)).state], [n, 'failed'])
  assert.match((await checks.list(boss)).find((m) => m.id === two)!.last!.parts[0]!.words, /not set a spending limit/)
})

test('a new key: it goes on working meanwhile, a bad one switches it off, and an old check says nothing about it', { skip }, async () => {
  const id = await added('groq')
  await checker.runOne('model')
  ms += 1000
  must(await admin.newKey(boss, id, 'pretend-key-that-is-wrong'))
  assert.equal((await row(id)).enabled, true)
  await checker.runOne('model')
  assert.deepEqual([(await row(id)).enabled, (await seen(id)).state], [false, 'failed'])
  // While a check runs with the wrong key, the admin puts in the right one: that check may not decide.
  ms += 1000
  must(await checks.ask(boss, id))
  const slow = new CheckRunner({ db: t.db, now, stillHere: async () => true, after: afterModelCheck, does: { model: async () => { ms += 1000; must(await admin.newKey(boss, id, KEY.groq!)); ms += 1000; return { ok: true, why: null, parts: [], costMicros: 0 } } } })
  await slow.runOne('model')
  assert.deepEqual([(await row(id)).enabled, (await seen(id)).state], [false, 'checking'], 'it is asked for once more')
  await checker.runOne('model')
  assert.equal((await row(id)).enabled, true)
  // A worker that dies between the check and its result: the check is done again, and nothing is half done.
  const dies = new CheckRunner({ db: t.db, now, stillHere: async () => true, does: { model: async () => ({ ok: true, why: null, parts: [], costMicros: 0 }) }, after: async (...a) => { await afterModelCheck(...a); throw new Error('killed') } })
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false, "passedAt" = NULL WHERE "id" = $1`, id)
  must(await checks.ask(boss, id))
  await assert.rejects(dies.runOne('model'), /killed/)
  assert.deepEqual([(await row(id)).enabled, (await t.q(`SELECT 1 AS x FROM "CoworkerCheck" WHERE "target" = $1 AND "status" <> 'done'`, id)).length], [false, 1])
})

test('stop, start, take away: jobs fall to another model and the person reads which one is gone', { skip }, async () => {
  await addModel(t, 'inside', { name: 'House', inside: true })
  const id = await added('groq')
  await checker.runOne('model')
  const start = async (modelId: string | null = id): Promise<string[]> => { ms += 1; return notes(t, must(await t.db.tx((q) => startJob(q, asha, { goal: 'Read the plan', coworkerId: 'w03', modelId }, new Date(ms)))).id) }
  assert.deepEqual(await start(), [])
  must(await admin.turn(boss, id, false))
  must(await admin.turn(boss, id, false))
  assert.equal((await seen(id)).state, 'stopped')
  assert.match((await start()).join(), /Cedar was chosen for this job, but it is not used. It was stopped by an admin/)
  must(await admin.turn(boss, id, true))
  assert.equal((await seen(id)).state, 'on')
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('*','tool',$1,'rig',now())`, `model:${id}`)
  assert.deepEqual(await admin.turn(boss, id, true), { ok: false, why: 'stopped-by-rig' })
  await t.q(`DELETE FROM "CoworkerSwitch"`)
  must(await admin.remove(boss, id))
  assert.deepEqual([(await admin.list(boss))!.models.map((m) => m.id), await t.q(`SELECT * FROM "CoworkerModelKey"`)], [['inside'], []])
  // A press with a model that is gone is refused; an earlier choice falls to the next one, and says so.
  must(await admin.turn(boss, 'inside', true))
  await t.q(`INSERT INTO "CoworkerModelChoice" ("organizationId","userId","target","modelId","setBy","setAt") VALUES ('firm-a','asha','*',$1,'asha',now())`, id)
  assert.deepEqual(await t.db.tx((q) => startJob(q, asha, { goal: 'Read the plan', coworkerId: 'w03', modelId: id }, new Date(ms))), { ok: false, why: 'no-such-model' })
  assert.match((await start(null)).join(), /Cedar is your own usual model, but it is not used. It is not on the list any more. House does this job/)
  assert.deepEqual([await admin.remove(boss, id), await admin.remove(boss, 'inside'), await admin.newKey(boss, 'inside', KEY.groq!)], [{ ok: false, why: 'not-found' }, { ok: false, why: 'not-yours' }, { ok: false, why: 'not-found' }])
  must(await admin.turn(boss, 'inside', false))
  assert.equal((await seen('inside')).state, 'stopped', 'a firm may stop one of RIG’s')
})

test('for whom and for what: also for a model on RIG’s list, where a firm can only take away', { skip }, async () => {
  await addModel(t, 'cedar', { name: 'Rig Cedar', price: 5 })
  must(await admin.change(boss, 'cedar', D({ name: 'Mine now', rupeesIn: 1, work: false, people: ['asha'] })))
  const mine = (await t.db.tx((q) => listModels(q, asha)))[0]!
  const his = (await t.db.tx((q) => listModels(q, ravi)))[0]!
  const hers = (await t.db.tx((q) => listModels(q, zoya)))[0]!
  assert.deepEqual([mine.name, mine.inMicros, mine.workAllowed, mine.forYou, his.forYou, hers.workAllowed, hers.forYou], ['Rig Cedar', BigInt(5), false, true, false, true, true])
  await t.q(`UPDATE "CoworkerModel" SET "workAllowed" = false WHERE "id" = 'cedar'`)
  must(await admin.change(boss, 'cedar', D({ work: true, roles: ['EMPLOYEE'] })))
  const now2 = (await t.db.tx((q) => listModels(q, asha)))[0]!
  assert.deepEqual([now2.workAllowed, now2.forYou, (await t.db.tx((q) => listModels(q, boss)))[0]!.forYou], [false, true, false])
  // The address of a machine of ours is not shown to a firm.
  await addModel(t, 'inside', { name: 'House', inside: true })
  assert.ok(!JSON.stringify((await admin.list(boss))!.models).includes('10.0.0.9'))
})

test('a check may ask a model that is off; a job never may, and a check never with the content of a job', { skip }, async () => {
  const id = await added('groq')
  const door = new ModelDoor({ db: t.db, keys, now, call: async () => ({ text: 'x', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }) })
  const job = async (coworker: string, label: number): Promise<string> => {
    const [j] = await t.q<{ id: string }>(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","label","createdAt","updatedAt","deadlineAt","maxSteps") VALUES (gen_random_uuid()::text,'firm-a','boss',$1,'x','planning',$2,$3::int,now(),now(),'2027-01-01',10) RETURNING "id"`, coworker, id, label)
    const a = await door.ask(issueTicket({ orgId: 'firm-a', userId: 'boss', projectId: null, coworkerId: coworker, jobId: j!.id }, 'model-door', keys, now()), 'k', { messages: [{ role: 'user', text: 'hi' }], maxOutput: 10 })
    return a.ok ? 'ok' : a.why
  }
  assert.deepEqual([await job('forge-check', 0), await job('w03', 0), await job('forge-check', 1)], ['ok', 'model-not-available', 'model-not-available'])
})

test('keys of wishes nobody finished are gone after an hour, and a dead look is taken up again', { skip }, async () => {
  const id = must(await admin.look(boss, { service: 'groq', address: null, key: KEY.groq! })).id
  await t.q(`UPDATE "CoworkerModelLook" SET "state" = 'looking', "startedAt" = $1::timestamptz`, new Date(ms).toISOString())
  assert.equal(await looks.runOne(), false)
  ms += 3 * 60_000
  assert.equal(await looks.runOne(), true)
  assert.equal((await admin.lookAt(boss, id))!.state, 'done')
  await looks.clean()
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerModelLook"`)).length, 1)
  ms += 3_600_000
  assert.deepEqual([(await looks.runOne()), await looks.clean(), (await t.q(`SELECT 1 AS x FROM "CoworkerModelLook"`)).length], [false, undefined, 0])
})
