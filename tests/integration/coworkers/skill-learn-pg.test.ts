// A way of working worth keeping: asked once, after a correction, thanks or the same work again. Never again after a no.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { offersFor } from '../../../lib/coworkers/offer-take'
import { proposals } from '../../../lib/coworkers/skill-book'
import { learnFrom, sameKind } from '../../../lib/coworkers/skill-learn'
import { Skills, skillsFor } from '../../../lib/coworkers/skills'
import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'zoya' }]
const HOUR = 3_600_000
const DAY = 24 * HOUR
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@example.com`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','School','ACTIVE','MEDIUM','asha',now())`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const table of ['CoworkerSkillUse', 'CoworkerNote', 'CoworkerSkill', 'CoworkerOffer', 'CoworkerOfferKind']) await t.q(`DELETE FROM "${table}"`) })

const bills: ToolDef = { id: 'bills', name: 'Bills', about: 'bills', actions: {
  read: defineAction({ risk: 'R', args: z.strictObject({ no: z.number() }), summary: (a) => `Read bill ${a.no}`, run: async (a) => ({ result: { no: a.no, from: 'Marble Mart' }, label: 'work', outsideText: false }) }),
} }
const SIX = [1, 2, 3, 4, 5, 6].map((no): [string, unknown] => ['bills.read', { no }])
/** Six real steps, then an answer. What it is told later is answered in one line. */
const works: Script = (h) => (h.turn === 1 ? SIX : 'Done.')
const world = async (script: Script = works) => {
  const w = await makeWorld(t, script, { more: (now) => [bills, ...ownTools({ skills: new Skills({ db: t.db, now }), db: t.db } as never).filter((x) => x.id === 'skills'), ...standingTools(t.db, now)] })
  const later = (ms: number): Date => { w.s.clock.ms += ms; return new Date(w.s.clock.ms) }
  const talk = async (jobId: string, text: string): Promise<void> => { const r = await say(t.db, asha, jobId, text, later(1000)); assert.ok(r.ok, JSON.stringify(r)); await w.drain() }
  const done = async (goal: string, ...words: string[]): Promise<string> => { const { jobId } = await w.job(goal); await w.drain(); for (const x of words) await talk(jobId, x); return jobId }
  /** The worker's hour comes. */
  const hour = () => learnFrom(t.db, later(HOUR + 1000))
  return { ...w, later, talk, done, hour, offers: offersFor(t.db, () => w.s.clock.ms) }
}
const GOAL = 'Check the contractor bills of this month against the measurement book and list every difference'

test('a correction is offered once, with the person’s own words; nobody else sees the card', { skip }, async () => {
  const w = await world()
  const jobId = await w.done(GOAL, 'That is wrong: transport must be its own line')
  assert.equal(await learnFrom(t.db, w.later(10 * 60_000)), 0, 'the person may still be writing')
  assert.equal(await w.hour(), 1)
  const [card] = await w.offers.list(asha)
  assert.deepEqual([card!.kind, card!.title, card!.jobId], ['skill', 'Keep how this was done?', jobId])
  assert.match(card!.why, /You corrected it: "That is wrong: transport must be its own line"/)
  for (const who of [ravi, zoya]) { assert.deepEqual(await w.offers.list(who), []); assert.equal((await w.offers.yes(who, card!.id)).ok, false) }
  assert.equal(await w.hour(), 0, 'each job is looked at once')
})

test('two workers at once make one card', { skip }, async () => {
  const w = await world()
  await w.done(GOAL, 'No, the total is wrong')
  const at = w.later(HOUR + 1000)
  const made = await Promise.all([learnFrom(t.db, at), learnFrom(t.db, at), learnFrom(t.db, at)])
  assert.equal(made.reduce((a, b) => a + b, 0), 1)
  assert.equal((await w.offers.list(asha)).length, 1)
})

test('thanks and the same work again are reasons; a plain end, a small job, a half-done one and a repeating one are not', { skip }, async () => {
  const one = await world()
  await one.done(GOAL, 'Thanks, perfect')
  assert.equal(await one.hour(), 1)
  assert.match((await one.offers.list(asha))[0]!.why, /You were happy with it/)

  await t.q(`DELETE FROM "CoworkerOffer"`)
  const two = await world()
  await two.done(GOAL)
  assert.equal(await two.hour(), 0, 'nothing said, and done for the first time')
  await two.done('Please check the contractor bills of this month against the measurement book, list every difference')
  assert.equal(await two.hour(), 1)
  assert.match((await two.offers.list(asha))[0]!.why, /asked for this kind of work before/)

  await t.q(`DELETE FROM "CoworkerOffer"`)
  const small = await world((h) => (h.turn === 1 ? SIX.slice(0, 5) : 'Done.'))
  await small.done(GOAL, 'Thanks, perfect')
  assert.equal(await small.hour(), 0, 'five steps are not a way of working')
  for (const change of [`"outcome" = 'partly'`, `"mode" = 'trial'`, `"scheduleId" = 's'`, `"status" = 'stopped'`]) {
    const w = await world()
    const id = await w.done(GOAL, 'Thanks, perfect')
    await t.q(`UPDATE "CoworkerJob" SET ${change} WHERE "id" = $1`, id)
    assert.equal(await w.hour(), 0, change)
  }
})

test('after a no, never again for this kind of work, also in other words and after months', { skip }, async () => {
  const w = await world()
  await w.done(GOAL, 'That is wrong, do it again')
  await w.hour()
  assert.equal(await w.offers.no(asha, (await w.offers.list(asha))[0]!.id), true)
  w.later(90 * DAY)
  await w.done('Check the bills of the contractor against the measurement book of this month and list every difference', 'Not correct: the rate is wrong')
  assert.equal(await w.hour(), 0)
  // Another kind of work may still ask.
  await w.done('Write the minutes of the site meeting from my notes and send me the open points', 'You forgot the open points')
  assert.equal(await w.hour(), 1)
})

test('a skill that was used is mended, not doubled', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['skills.read', { skill: { id: 'k12', name: 'Compare quotes' } }]] : 'Compared.'))
  await w.done('Compare the three quotes for tiles', 'That is wrong: GST must be on its own line')
  assert.equal(await w.hour(), 1)
  const [card] = await w.offers.list(asha)
  assert.deepEqual([card!.kind, card!.title], ['skill-change', 'Work your correction into "Compare quotes"?'])
  assert.equal(await w.offers.no(asha, card!.id), true)
})

test('yes: a coworker writes it down from the record, may do nothing else, and the text waits for the person again', { skip }, async () => {
  const w = await world((h) => {
    if (h.goal.startsWith('Write down how the work below is done')) return h.turn === 1 ? [['mail.send', { to: 'x@example.com', text: 'b' }], ['skills.save', { name: 'Check bills', useWhen: 'Bills of a contractor must be checked', steps: '1. Read every bill.\n2. Put transport on its own line.\n3. Check every total again at the end.' }]] : 'Written down.'
    return h.turn === 1 ? SIX : 'Done.'
  })
  await w.done(GOAL, 'That is wrong: transport must be its own line')
  await w.hour()
  const [card] = await w.offers.list(asha)
  const got = await Promise.all([w.offers.yes(asha, card!.id), w.offers.yes(asha, card!.id)])
  assert.equal(got.filter((g) => g.ok).length, 1, 'pressed twice: one job')
  await w.drain()
  const [j] = await t.q<{ id: string; mode: string; status: string; goal: string }>(`SELECT * FROM "CoworkerJob" WHERE "standing"->>'kind' = 'learn'`)
  assert.deepEqual([j!.mode, j!.status], ['prepare', 'done'])
  assert.equal((await t.q<{ title: string | null }>(`SELECT "title" FROM "CoworkerJob" WHERE "id" = $1`, j!.id))[0]!.title, 'Write down how it was done')
  const brief = w.heard.find((h) => h.goal.startsWith('Write down how'))!.brief
  assert.match(brief, /bills\.read: Read bill 1/)
  assert.match(brief, /transport must be its own line/)
  assert.match(brief, /<data>/)
  assert.deepEqual(w.s.world.effects.filter((e) => e.tool === 'mail.send'), [])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'mail' AND "status" <> 'refused'`, j!.id)).length, 0, 'no mail, and no card for one')
  const [p] = await t.db.tx((q) => proposals(q, asha))
  assert.equal(p!.name, 'Check bills')
  assert.equal((await t.db.tx((q) => skillsFor(q, asha))).some((s) => s.name === 'Check bills'), false, 'not in use before the second yes')
  // Writing it down is no job to learn from.
  assert.equal(await w.hour(), 0)
})

test('someone who left is not asked, and their job is not looked at again', { skip }, async () => {
  const w = await world()
  await w.done(GOAL, 'That is wrong, do it again')
  assert.equal(await learnFrom(t.db, w.later(HOUR + 1000), async () => false), 0)
  assert.equal(await w.hour(), 0)
})

test('the same kind of work is known in other words, and not by a few common words', () => {
  assert.equal(sameKind(GOAL, 'Please list every difference between the contractor bills of this month and the measurement book, check them'), true)
  for (const other of ['Check the weather', 'Check the tender documents for missing papers and list them', 'Compare the bills', '']) assert.equal(sameKind(GOAL, other), false, other)
})
