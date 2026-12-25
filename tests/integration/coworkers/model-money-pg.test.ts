// The money for outside models (M07) on a real Postgres: limits, the note at 80%, standing still at 100%, asking and raising.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { ModelChanges } from '../../../lib/coworkers/model-change'
import { mostTokens, type ModelAsk, type ModelCaller } from '../../../lib/coworkers/model-door'
import { rupees } from '../../../lib/coworkers/money'
import { MoneyPage } from '../../../lib/coworkers/money-page'
import { wakeForNewMonth } from '../../../lib/coworkers/stand-still'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { keys, skip, type TestDb } from './harness'
import { addModel, asha, boss, clean, jobRow, modelsWorld, must, notes, ravi, zoya } from './models-world'
import { makeWorld } from './world'

let t: TestDb
before(async () => { if (!skip) t = await modelsWorld() })
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (skip) return; await clean(t); await t.q(`DELETE FROM "CoworkerMoneyNote"`) })

/** `atlas` costs one rupee for a thousand words written, and every answer counts as `spend` rupees. */
async function world(o: { spend?: number; steps?: number; hang?: boolean } = {}) {
  let calls = 0
  let running = 0
  let most = 0
  const call: ModelCaller = async (m, ask) => {
    calls += 1
    running += 1
    most = Math.max(most, running)
    if (o.hang) await new Promise((r) => setTimeout(r, 300))
    running -= 1
    const turn = ask.messages.filter((x) => x.role === 'assistant').length + 1
    const base = { tokensIn: 0, tokensOut: m.isPrivate ? 10 : Math.round((o.spend ?? 1) * 1000) }
    return turn <= (o.steps ?? 3) && (ask.tools ?? []).length > 0 ? { ...base, text: '', finish: 'tool-calls', toolCalls: [{ id: `c${calls}`, name: 'web__open', args: JSON.stringify({ url: `https://site.example/${turn}` }) }] } : { ...base, text: 'Done.', toolCalls: [], finish: 'stop' }
  }
  const w = await makeWorld(t, () => 'unused', { call })
  const now = (): number => w.s.clock.ms
  const money = new MoneyPage({ db: t.db, now })
  await addModel(t, 'atlas', { out: 1_000_000, writes: 1000 })
  const job = async (who = asha, model = 'atlas'): Promise<string> => {
    const j = await w.job('Look at the pages', { orgId: who.orgId, userId: who.userId })
    await t.q(`UPDATE "CoworkerJob" SET "modelId" = $2, "modelBy" = 'job' WHERE "id" = $1`, j.jobId, model)
    return j.jobId
  }
  const limit = async (scope: 'job' | 'user' | 'firm', amount: number | null, person: string | null = null) => must(await money.set(boss, { scope, person, rupees: amount }))
  return { ...w, now, money, job, limit, calls: () => calls, most: () => most }
}
/** What one small question sets aside, in rupees: all it could write. */
const ASK: ModelAsk = { messages: [{ role: 'user', text: 'hi' }], maxOutput: 100 }

test('20 calls at once cannot pass a limit, whichever of the four it is', { skip }, async () => {
  for (const [scope, person] of [['firm', null], ['user', null], ['user', 'asha'], ['job', null]] as const) {
    await clean(t)
    const w = await world({ hang: true, spend: 0.1 })
    await w.limit('firm', 1000)
    await w.limit(scope, 0.75, person)
    if (person) await w.limit('user', 1000)
    const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => (scope === 'job' && i > 0 ? null : w.s.job({ userId: scope === 'firm' ? ['asha', 'ravi', 'boss'][i % 3]! : 'asha' }))))
    const jobs = ids.map((j) => j ?? ids[0]!)
    for (const j of jobs) await t.q(`UPDATE "CoworkerJob" SET "modelId" = 'atlas' WHERE "id" = $1`, j.jobId)
    const said = await Promise.all(jobs.map((j, i) => w.door.ask(issueTicket(j, 'model-door', keys, w.now()), `k${i}`, ASK)))
    const each = 0.1
    assert.equal(said.filter((x) => x.ok).length, Math.floor(0.75 / each), `${scope} ${person}: ${said.filter((x) => !x.ok).map((x) => !x.ok && x.why).join()}`)
    assert.ok(said.every((x) => x.ok || (x.why === 'money-limit' && x.scope === scope)))
    const [sum] = await t.q<{ n: bigint }>(`SELECT sum(COALESCE("costMicros","reservedMicros"))::bigint AS n FROM "CoworkerModelCall"`)
    assert.ok(Number(sum!.n) <= 750_000, String(sum!.n))
  }
  assert.ok(mostTokens({ ...ASK, tools: [], think: 'normal', messages: ASK.messages }) > 0)
})

test('a job at its limit stands still, asks its person, and goes on where it was when the admin allows more', { skip }, async () => {
  const w = await world({ steps: 4 })
  await w.limit('firm', 100)
  await w.limit('job', 3)
  const id = await w.job()
  await w.drain()
  assert.equal(w.calls(), 3, 'three answers of one rupee each fit into three')
  assert.deepEqual([(await jobRow(t, id)).status, (await jobRow(t, id)).statusReason], ['waiting', 'needs-money'])
  assert.deepEqual(await notes(t, id), ['This job has used more than 80% of the money it may use (₹3).', 'This job has used the money it may use (₹3). You can ask your admin for more, or go on with q, which costs nothing.'])
  await w.drain()
  assert.equal(w.calls(), 3, 'it does not knock again by itself')

  for (const who of [ravi, zoya]) assert.deepEqual(await w.money.askMore(who, id, 'please'), { ok: false, why: 'not-found' })
  const both = await Promise.all([w.money.askMore(asha, id, 'It is for the tender on Friday'), w.money.askMore(asha, id, 'again')])
  assert.deepEqual(both.map((x) => (x.ok ? 'ok' : x.why)).sort(), ['asked-already', 'ok'])
  const [a] = (await w.money.firm(boss))!.asks
  assert.deepEqual([a!.name, a!.scope, a!.limit, a!.used, a!.jobId], ['Asha', 'job', 3, 3, id])
  assert.ok((await t.q<{ userId: string; title: string }>(`SELECT * FROM "Notification"`)).every((n) => n.userId === 'boss' && /Asha asks for more money/.test(n.title)))
  assert.deepEqual((await w.money.firm(zoya))!.asks, [], 'another firm sees nothing of it')

  for (const who of [asha, ravi]) assert.deepEqual(await w.money.answer(who, a!.id, 50), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await w.money.answer(zoya, a!.id, 50), { ok: false, why: 'not-found' })
  assert.deepEqual(await w.money.answer(boss, a!.id, 3), { ok: false, why: 'too-little' })
  assert.deepEqual(await w.money.answer(boss, a!.id, -1), { ok: false, why: 'bad-amount' })
  const twice = await Promise.all([w.money.answer(boss, a!.id, 10), w.money.answer(boss, a!.id, null)])
  assert.equal(twice.filter((x) => x.ok).length, 1, 'of two answers only the first one counts')
  if (!twice[0]!.ok) return // the no came first: the next test is about that
  await w.drain()
  assert.equal((await jobRow(t, id)).answer, 'Done.')
  assert.equal(w.calls(), 5)
  assert.equal(w.s.world.effects.length, 4, 'each page once')
  assert.deepEqual(w.faults, [])
  // More for this job is not more for the next one.
  const next = await w.job()
  await w.drain()
  assert.equal((await jobRow(t, next)).statusReason, 'needs-money')
})

test('the admin says no: the job stays where it is, and goes on with a model of our own when the person wants that', { skip }, async () => {
  const w = await world()
  await w.limit('firm', 100)
  await w.limit('job', 2)
  const id = await w.job()
  await w.drain()
  must(await w.money.askMore(asha, id, ''))
  must(await w.money.answer(boss, (await w.money.firm(boss))!.asks[0]!.id, null))
  await w.drain()
  assert.equal((await jobRow(t, id)).statusReason, 'needs-money')
  assert.match((await notes(t, id)).at(-1)!, /said no to more money/)
  assert.equal((await w.money.askMore(asha, id, 'once more')).ok, true, 'asking again is not forbidden')
  must(await new ModelChanges({ db: t.db, now: w.now }).ask(asha, id, 'qwen'))
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
  assert.deepEqual(w.faults, [])
})

test('no limit for the firm: no outside model is asked at all, and the words say what to do; setting one lets the job go on', { skip }, async () => {
  const w = await world()
  const id = await w.job()
  await w.drain()
  assert.equal(w.calls(), 0)
  assert.match((await notes(t, id)).join(), /has not set a spending limit yet, so no outside model is asked. You can ask your admin/)
  assert.deepEqual((await w.money.mine(asha)).open, false)
  must(await w.money.askMore(asha, id, ''))
  assert.equal((await w.money.firm(boss))!.asks[0]!.scope, 'firm')
  assert.deepEqual(await w.money.set(asha, { scope: 'firm', rupees: 100 }), { ok: false, why: 'not-allowed' })
  await w.limit('firm', 100)
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
})

test('at 80% there is one note for each limit and month; of the firm’s money only admins read the sums', { skip }, async () => {
  const w = await world({ steps: 5 })
  await w.limit('firm', 7)
  await w.limit('user', 6.5)
  const id = await w.job()
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
  assert.deepEqual(await notes(t, id), ['You have used more than 80% of your money for this month (₹6.50).'])
  const bells = await t.q<{ userId: string; title: string; body: string }>(`SELECT * FROM "Notification"`)
  assert.deepEqual(bells.map((b) => [b.userId, b.title, b.body]), [['boss', 'Most of the money for AI models is used', 'More than 80% of the ₹7 for this month.']])
  // Raised: the new limit gets its own note when its time comes, and the old one is not said again.
  await w.limit('user', 100)
  await w.limit('firm', 100)
  await w.job()
  await w.drain()
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerMoneyNote"`)).length, 2)
})

test('one person’s own limit goes before the one for everybody, up and down; taking it away brings the general one back', { skip }, async () => {
  const w = await world({ steps: 1 })
  await w.limit('firm', 1000)
  await w.limit('user', 1)
  await w.limit('user', 50, 'ravi')
  const [a, r] = [await w.job(asha), await w.job(ravi)]
  await w.drain()
  assert.deepEqual([(await jobRow(t, a)).statusReason, (await jobRow(t, r)).status], ['needs-money', 'done'])
  const page = (await w.money.firm(boss))!
  assert.deepEqual(page.people.map((p) => [p.id, p.used, p.limit, p.own]), [['asha', 1, 1, false], ['boss', 0, 1, false], ['ravi', 2, 50, true]])
  assert.deepEqual([page.firm.used, page.firm.limit, page.eachPerson, page.eachJob], [3, 1000, 1, null])
  assert.deepEqual((await w.money.mine(ravi)).mine, { limit: 50, used: 2, near: false })
  await w.limit('user', null, 'ravi')
  assert.equal((await w.money.mine(ravi)).mine.limit, 1)
  assert.deepEqual(await w.money.set(boss, { scope: 'user', person: 'zoya', rupees: 5 }), { ok: false, why: 'not-found' }, 'nobody of another firm')
  assert.deepEqual(await w.money.set(boss, { scope: 'firm', person: 'asha', rupees: 5 }), { ok: false, why: 'not-found' })
  for (const bad of [-1, 1.234, Number.NaN, Infinity, 1e12]) assert.deepEqual(await w.money.set(boss, { scope: 'firm', rupees: bad }), { ok: false, why: 'bad-amount' })
  assert.equal(await w.money.firm(asha), null)
})

test('a new month has new money: the job goes on by itself, also after its days were over', { skip }, async () => {
  const w = await world({ steps: 2 })
  await w.limit('firm', 1000)
  await w.limit('user', 2)
  const id = await w.job()
  await w.drain()
  assert.equal((await jobRow(t, id)).statusReason, 'needs-money')
  assert.equal(await t.db.tx((q) => wakeForNewMonth(q, new Date(w.now()))), 0, 'not in the same month')
  w.s.clock.ms = Date.UTC(2027, 0, 1, 0, 5)
  assert.equal(await t.db.tx((q) => wakeForNewMonth(q, new Date(w.now()))), 1)
  assert.equal(await t.db.tx((q) => wakeForNewMonth(q, new Date(w.now()))), 0)
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
})

test('a helper at the limit stops the whole job’s money, the person reads it in their talk, and Stop still works', { skip }, async () => {
  const w = await world()
  await w.limit('firm', 1000)
  await w.limit('job', 2)
  const id = await w.job()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = 'waiting-for-helper' WHERE "id" = $1`, id)
  const kid = await w.job()
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, kid, id)
  await w.drain()
  assert.equal((await jobRow(t, kid)).statusReason, 'needs-money')
  assert.match((await notes(t, id)).at(-1)!, /used the money it may use \(₹2\)/)
  assert.deepEqual(await notes(t, kid), [])
  must(await w.money.askMore(asha, id, 'for the helper'))
  must(await w.money.answer(boss, (await w.money.firm(boss))!.asks[0]!.id, 20))
  await w.drain()
  assert.equal((await jobRow(t, kid)).status, 'done')
  const again = await w.job()
  await w.limit('job', 1)
  await w.drain()
  assert.equal(await w.main.stop('firm-a', 'asha', again), true)
  assert.equal((await jobRow(t, again)).status, 'stopped')
  assert.deepEqual(await w.money.askMore(asha, again, ''), { ok: false, why: 'not-standing' })
  must(await say(t.db, asha, again, 'Go on', new Date(w.now())))
})

test('rupees are written as people write them here', { skip: false }, () => {
  assert.deepEqual([0, 5_000, 12_500_000, 120_000_000_000, 3_000_000, 1].map(rupees), ['₹0', 'less than ₹0.01', '₹12.50', '₹1,20,000', '₹3', 'less than ₹0.01'])
})
