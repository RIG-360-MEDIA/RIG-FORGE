// Promises in other words: our own private model picks numbers, code keeps the quote and the day, the person gets a card.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { makeOffer, mayOffer, Offers } from '../../../lib/coworkers/offers'
import { noteOwnWords } from '../../../lib/coworkers/own-word'
import { findPromises, type PromiseConfig } from '../../../lib/coworkers/promise-find'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const [LATER, DAY] = [11 * 60_000, 86_400_000]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ('asha','firm-a','asha','asha@example.com','x','EMPLOYEE',now())`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerPromiseLook', 'CoworkerOffer', 'CoworkerOfferKind', 'CoworkerSwitch', 'CoworkerJob']) await t.q(`DELETE FROM "${x}"`) })

async function world(answer: (brief: string) => string | Promise<string>) {
  const asked: string[] = []
  const w = await makeWorld(t, async (h) => { if (h.coworker !== 'aside' || !/\n1\. /.test(h.brief)) return 'Fine.'; asked.push(h.brief); return answer(h.brief) })
  const now = (): number => w.s.clock.ms
  let here = true
  const find = () => findPromises({ db: t.db, now, lookMs: 5, stillHere: async () => here, ask: (who, key, ask, signal) => w.door.ask(issueTicket(who, 'model-door', keys, now()), key, ask, 'coworker', signal) })
  const talk = async (goal: string, more: readonly string[] = [], parts?: unknown): Promise<string> => {
    const j = await w.job(goal)
    await w.drain()
    for (const text of more) { w.s.clock.ms += 1000; assert.equal((await say(t.db, asha, j.jobId, text, new Date(now()), [], [], null, parts)).ok, true); await w.drain() }
    return j.jobId
  }
  const cards = () => t.q<{ title: string; why: string; body: { on: string } }>(`SELECT "title","why","body" FROM "CoworkerOffer" WHERE "kind" = 'own-word' ORDER BY "title"`)
  return { w, now, find, talk, asked, cards, later: (ms = LATER) => { w.s.clock.ms += ms }, gone: () => { here = false } }
}

test('a promise in other words becomes a card with the person’s own sentence and its day; the same talk is not read twice', { skip }, async () => {
  const x = await world(() => '[1]')
  await x.talk('Write to the client. The drawing reaches you on 5 January 2099.', ['Make the list by 6 January 2099.'])
  x.later(6 * 60_000)
  assert.equal(await x.find(), null, 'the model is free, but the person may still be writing')
  assert.equal(x.asked.length, 0)
  x.later()
  assert.equal(await x.find(), 1)
  assert.match(x.asked[0]!, /1\. The drawing reaches you on 5 January 2099\.\n2\. Make the list by 6 January 2099\./)
  assert.deepEqual((await x.cards()).map((c) => [c.title, c.why, c.body.on]), [['The drawing reaches you on 5 January 2099.', 'You wrote: "The drawing reaches you on 5 January 2099."', '2099-01-05']])
  x.later()
  assert.deepEqual([await x.find(), x.asked.length], [null, 1])
  assert.equal(await noteOwnWords(t.db, new Date(x.now()), async () => true), 0)
})

test('the number stands for its own sentence, also when it is not the first', { skip }, async () => {
  const x = await world(() => '[2]')
  await x.talk('Ravi brings the steel on 4 January 2099. The drawing reaches you on 5 January 2099.')
  x.later()
  assert.equal(await x.find(), 1)
  assert.match(x.asked[0]!, /1\. .*steel.*\n2\. The drawing/)
  assert.deepEqual((await x.cards()).map((c) => [c.title, c.body.on]), [['The drawing reaches you on 5 January 2099.', '2099-01-05']])
})

test('an answer that comes while the model is taken away may be cut off: it counts for nothing', { skip }, async () => {
  const x = await world(() => '[1]')
  await x.talk('The drawing reaches you on 5 January 2099.')
  x.later()
  const late: PromiseConfig['ask'] = async (_who, _key, _ask, signal) => {
    await x.w.job('Urgent work')
    while (!signal!.aborted) await new Promise((r) => { setTimeout(r, 5) })
    return { ok: true, reply: { text: '[1]' } } as never
  }
  assert.equal(await findPromises({ db: t.db, now: x.now, lookMs: 5, stillHere: async () => true, ask: late }), null)
  assert.deepEqual(await x.cards(), [])
})

test('no day, only what code sees itself, or pasted words: no model is asked', { skip }, async () => {
  const x = await world(() => '[1]')
  await x.talk('Write a short letter.')
  await x.talk("I'll send the drawing on 5 January 2099.")
  await x.talk('Read this.', ['The steel reaches you on 5 January 2099.'], [{ from: 0, to: 40, how: 'pasted' }])
  x.later()
  while ((await x.find()) !== null);
  assert.deepEqual([x.asked, await x.cards()], [[], []])
})

test('an answer that makes no sense is asked for again, five times at most, and makes no card', { skip }, async () => {
  const x = await world(() => 'I think the first one.')
  await x.talk('The drawing reaches you on 5 January 2099.')
  for (let i = 0; i < 8; i++) { x.later(60_000 * 11); assert.equal(await x.find(), null) }
  assert.deepEqual([x.asked.length, await x.cards()], [5, []])
})

test('somebody needs the model: it lets go at once, and that is no failed try', { skip }, async () => {
  let first = true
  const x = await world(async () => {
    if (first) { first = false; await x.w.job('Urgent work'); await new Promise((r) => { setTimeout(r, 60) }) }
    return '[1]'
  })
  await x.talk('The drawing reaches you on 5 January 2099.')
  x.later()
  assert.equal(await x.find(), null)
  assert.deepEqual(await t.q(`SELECT "tries","upTo" FROM "CoworkerPromiseLook"`), [{ tries: 0, upTo: null }])
  await x.w.drain(); x.later()
  assert.equal(await x.find(), 1)
})

test('not for a person who left, whom an admin stopped, or who turned these cards off; each talk once by several workers', { skip }, async () => {
  const x = await world(() => '[1]')
  await x.talk('The drawing reaches you on 5 January 2099.')
  x.later()
  await t.q(`INSERT INTO "CoworkerOfferKind" ("organizationId","userId","kind","offWhy","offAt") VALUES ('firm-a','asha','own-word','You turned it off.',now())`)
  assert.equal(await x.find(), null)
  await t.q(`DELETE FROM "CoworkerOfferKind"`)
  const made = await Promise.all([x.find(), x.find(), x.find()])
  assert.deepEqual([made.filter((n) => n === 1).length, x.asked.length], [1, 1])
  await x.talk('The door list reaches you on 7 January 2099.')
  x.later()
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','person','asha','boss',now())`)
  assert.equal(await x.find(), 0)
  await t.q(`DELETE FROM "CoworkerSwitch"`)
  await x.talk('The window list reaches you on 8 January 2099.')
  x.later(); x.gone()
  assert.deepEqual([await x.find(), x.asked.length], [0, 1])
})

test('cards for promises never go quiet by themselves; only the person turns them off', { skip }, async () => {
  const at = (d: number): Date => new Date(Date.parse('2026-12-01T06:00:00Z') + d * DAY)
  const offers = new Offers({ db: t.db, take: {}, now: () => at(1).getTime() })
  for (let i = 0; i < 6; i++) {
    const r = await t.db.tx((q) => makeOffer(q, asha, { kind: 'own-word', source: `s${i}`, title: `Send ${i}`, why: 'x', body: {} }, at(0)))
    assert.ok(r.ok, String(i))
    assert.equal(await offers.no(asha, r.id), true)
  }
  const may = () => t.db.tx((q) => mayOffer(q, asha, 'own-word', at(2)))
  assert.equal(await may(), null)
  await t.q(`INSERT INTO "CoworkerOfferKind" ("organizationId","userId","kind","offWhy","offAt") VALUES ('firm-a','asha','own-word','Shown 3 times, never taken: 3 times no, 0 times not answered.',now())`)
  assert.equal(await may(), null, 'it went off by itself before this rule')
  await t.q(`UPDATE "CoworkerOfferKind" SET "offWhy" = 'You turned it off.'`)
  assert.equal(await may(), 'switched-off')
})
