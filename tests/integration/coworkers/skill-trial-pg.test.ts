// A skill is tried on the person's own earlier jobs before it is used: nothing leaves, nothing lasts, and only then "Use it".
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { learnFrom } from '../../../lib/coworkers/skill-learn'
import { settleUses } from '../../../lib/coworkers/skill-settle'
import { startTrial, trialOf, useSkill } from '../../../lib/coworkers/skill-trial'
import { Skills, skillsFor } from '../../../lib/coworkers/skills'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, boss, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-a', userId: 'boss' }, { orgId: 'firm-b', userId: 'zoya' }]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@example.com`, role)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','School','ACTIVE','MEDIUM','asha',now())`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const table of ['CoworkerSkillTrial', 'CoworkerSkillUse', 'CoworkerNote', 'CoworkerSkill', 'CoworkerOffer', 'CoworkerOfferKind']) await t.q(`DELETE FROM "${table}"`) })

const STEPS = '1. Write the snags floor by floor.\n2. Send the list to the site team.\n3. Check every photo number at the end.'
const SNAGS = { name: 'Snag list', useWhen: 'After a walk through a building, a list of snags is wanted', steps: STEPS, says: ['make the snag list', 'list the snags', 'snag list banao'] }
const world = async (script: Script = () => 'Old list.') => {
  const w = await makeWorld(t, script, { more: (now) => [...ownTools({ skills: new Skills({ db: t.db, now }), db: t.db } as never).filter((x) => x.id === 'skills'), ...standingTools(t.db, now)] })
  const now = () => new Date((w.s.clock.ms += 1000))
  const skills = new Skills({ db: t.db, now: () => w.s.clock.ms })
  const past = async (...goals: string[]): Promise<string[]> => { const ids: string[] = []; for (const g of goals) { ids.push((await w.job(g)).jobId); await w.drain() } return ids }
  /** A coworker wrote it, so it waits for the person. */
  const draft = async (over: Partial<typeof SNAGS> = {}): Promise<string> => { const { jobId } = await w.job('Write it down'); await w.drain(); const r = await skills.fromCoworker({ ...asha, jobId }, { ...SNAGS, ...over }); assert.ok(r.ok, JSON.stringify(r)); return r.id }
  const trial = (id: string, who = asha, jobs: string[] | null = null) => startTrial(t.db, who, id, jobs, now())
  const view = (id: string, who = asha) => t.db.tx((q) => trialOf(q, who, id))
  return { ...w, now, skills, past, draft, trial, view }
}

test('tried on two earlier jobs: what it would send is held back and shown, and the old jobs stay as they were', { skip }, async () => {
  let trying = false
  const w = await world((h) => (!trying ? 'Old list.' : h.turn === 1 ? [['mail.send', { to: 'site@example.com', text: 'The list' }], ['files.move', { folder: 'x', name: 'a' }], ['web.search', { words: 'snag' }]] : 'New list, floor by floor.'))
  const [a, b, other] = await w.past('Make the snag list for the ground floor', 'Please list the snags of the first floor', 'What is the weather tomorrow?')
  const id = await w.draft()
  assert.deepEqual(await useSkill(t.db, asha, id, STEPS, false, () => w.s.clock.ms), { ok: false, why: 'not-tried-yet' })
  trying = true
  const started = await w.trial(id)
  assert.ok(started.ok, JSON.stringify(started))
  assert.equal(started.jobs, 2)
  assert.equal((await w.view(id))!.state, 'running')
  assert.deepEqual(await useSkill(t.db, asha, id, STEPS, false, () => w.s.clock.ms), { ok: false, why: 'trial-is-running' })
  assert.deepEqual(await w.trial(id), { ok: false, why: 'already-running' })
  const from = w.heard.length
  await w.drain()
  const v = (await w.view(id))!
  assert.equal(v.state, 'worked')
  assert.deepEqual(v.runs.map((r) => r.wasJobId).sort(), [a, b].sort())
  for (const r of v.runs) {
    assert.deepEqual([r.oldAnswer, r.newAnswer, r.ended], ['Old list.', 'New list, floor by floor.', 'worked'])
    assert.deepEqual(r.held, ['Send to site@example.com: The list', 'Move a'])
  }
  assert.deepEqual(w.s.world.effects, [], 'nothing left Forge')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "status" = 'waiting'`)).length, 0, 'and no yes was asked')
  assert.match(w.heard[from]!.brief, /This is a trial\. Nothing is sent, changed or kept\./)
  assert.match(w.heard[from]!.brief, /Write the snags floor by floor/)
  assert.equal(w.heard.slice(from).some((h) => /weather/.test(h.brief)), false, other)
  // Choosing is tried too.
  assert.deepEqual([v.chosen.lookedAt, v.chosen.fits.map((f) => f.jobId).sort(), v.chosen.fits.every((f) => f.first)], [4, [a, b].sort(), true])
  assert.equal((await t.db.tx((q) => skillsFor(q, asha))).some((s) => s.name === 'Snag list'), false, 'not in use before the press')
  const used = await useSkill(t.db, asha, id, STEPS, false, () => w.s.clock.ms)
  assert.ok(used.ok, JSON.stringify(used))
  assert.equal((await t.db.tx((q) => skillsFor(q, asha))).find((s) => s.name === 'Snag list')!.state, 'on-trial')
})

test('a trial counts for nothing: no use, no learning, and not as an earlier job for the next trial', { skip }, async () => {
  const w = await world()
  await w.past('Make the snag list for the ground floor')
  const id = await w.draft()
  assert.ok((await w.trial(id)).ok)
  await w.drain()
  w.s.clock.ms += 25 * 3_600_000
  await settleUses(t.db, w.now())
  await learnFrom(t.db, w.now())
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerSkillUse" WHERE "ended" IS NOT NULL`)).length, 0)
  const again = await w.trial(id)
  assert.ok(again.ok)
  assert.equal(again.jobs, 1)
  assert.equal((await w.view(id))!.chosen.lookedAt, 2, 'the job itself and the one that wrote the skill')
})

test('one that did not finish is not "worked"; the person can still say use it anyway', { skip }, async () => {
  let trying = false
  const w = await world(() => { if (trying) throw new Error('broken'); return 'Old list.' })
  await w.past('Make the snag list for the ground floor')
  const id = await w.draft()
  trying = true
  assert.ok((await w.trial(id)).ok)
  await w.drain()
  assert.equal((await w.view(id))!.state, 'not-finished')
  assert.deepEqual(await useSkill(t.db, asha, id, STEPS, false, () => w.s.clock.ms), { ok: false, why: 'trial-did-not-work' })
  assert.equal((await useSkill(t.db, asha, id, 'other words', true, () => w.s.clock.ms)).ok, false, 'only the text the person saw')
  assert.ok((await useSkill(t.db, asha, id, STEPS, true, () => w.s.clock.ms)).ok)
})

test('nobody tries or sees another person’s skill; a firm’s one only for an admin', { skip }, async () => {
  const w = await world()
  await w.past('Make the snag list for the ground floor')
  const id = await w.draft()
  for (const who of [ravi, zoya, boss]) { assert.deepEqual(await w.trial(id, who), { ok: false, why: 'not-found' }); assert.equal(await w.view(id, who), null); assert.equal((await useSkill(t.db, who, id, STEPS, true)).ok, false) }
  assert.ok((await w.trial(id)).ok)
  for (const who of [ravi, zoya, boss]) assert.equal(await w.view(id, who), null)
  // Jobs of someone else are never tried on, also when they are named.
  const { jobId: theirs } = await w.job('Make the snag list for the roof', { userId: 'ravi' })
  await w.drain()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "mode" = 'trial'`)
  const r = await w.trial(id, asha, [theirs])
  assert.deepEqual([r.ok, !r.ok && r.why], [false, 'no-job-fits'])
})

test('trying out what a colleague wrote is reading somebody else’s words; one’s own is not', { skip }, async () => {
  const w = await world()
  await w.past('Make the snag list for the ground floor')
  const id = await w.draft()
  const marked = async (): Promise<boolean[]> => (await t.q<{ x: boolean }>(`SELECT "sawOutsideText" AS x FROM "CoworkerJob" WHERE "mode" = 'trial' ORDER BY "createdAt" DESC LIMIT 1`)).map((r) => r.x)
  assert.ok((await w.trial(id)).ok)
  assert.deepEqual(await marked(), [false])
  await w.drain()
  await t.q(`UPDATE "CoworkerNote" SET "scope" = 'firm', "userId" = 'ravi', "status" = 'proposed' WHERE "id" = $1`, id)
  await t.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'asha'`)
  try { assert.ok((await w.trial(id)).ok); assert.deepEqual(await marked(), [true]) } finally { await t.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'asha'`) }
})

test('no earlier job fits: it says so and shows what choosing did; blanks cannot be tried', { skip }, async () => {
  const w = await world()
  const [weather] = await w.past('What is the weather tomorrow?')
  const id = await w.draft()
  const r = await w.trial(id)
  assert.deepEqual([r.ok, !r.ok && r.why, !r.ok && r.chosen!.fits], [false, 'no-job-fits', []])
  // The person may still pick a job themselves.
  assert.ok((await w.trial(id, asha, [weather!])).ok)
  await w.drain()
  const blank = await w.draft({ name: 'Letter', steps: 'Write to {client} and check it.' })
  assert.deepEqual(await w.trial(blank), { ok: false, why: 'has-blanks' })
})

test('a new skill that pushes a good one aside is shown', { skip }, async () => {
  const w = await world()
  const kept = await w.skills.write(asha, { scope: 'me', ...SNAGS, name: 'Old snags', says: ['make the snag list'] })
  assert.ok(kept.ok)
  const [job] = await w.past('Make the snag list for the ground floor')
  const [s] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerSkill" WHERE "topic" = 'old snags'`)
  await t.q(`INSERT INTO "CoworkerSkillUse" ("organizationId","jobId","skillId","noteId","userId","how","at","ended") VALUES ('firm-a',$1,$2,$3,'asha','read',now(),'well') ON CONFLICT DO NOTHING`, job, s!.id, kept.id)
  await t.q(`UPDATE "CoworkerSkillUse" SET "how" = 'read', "ended" = 'well' WHERE "jobId" = $1 AND "skillId" = $2`, job, s!.id)
  const id = await w.draft({ name: 'New snags', says: ['make the snag list for the ground floor', 'make the snag list'] })
  assert.ok((await w.trial(id)).ok)
  assert.deepEqual((await w.view(id))!.chosen.inTheWay.map((x) => x.skill), ['Old snags'])
})

test('the files the person gave then are there again as copies, with the privacy of the old job', { skip }, async () => {
  const w = await world()
  const [a] = await w.past('Make the snag list for the ground floor')
  await t.q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","name","type","size","sha256","bytes","createdAt","no") VALUES ('f-1','firm-a','asha',$1,'person','walk.txt','text/plain',1,repeat('a',64),'x'::bytea,now(),1),('f-2','firm-a','asha',$1,'coworker','list.txt','text/plain',1,repeat('b',64),'y'::bytea,now(),2)`, a)
  await t.q(`UPDATE "CoworkerJob" SET "label" = 2 WHERE "id" = $1`, a)
  const id = await w.draft()
  assert.ok((await w.trial(id)).ok)
  const [j] = await t.q<{ id: string; label: number }>(`SELECT * FROM "CoworkerJob" WHERE "mode" = 'trial'`)
  assert.equal(j!.label, 2)
  assert.match((await t.q<{ title: string | null }>(`SELECT "title" FROM "CoworkerJob" WHERE "id" = $1`, j!.id))[0]!.title!, /^Try out: /)
  assert.deepEqual((await t.q<{ name: string; no: number }>(`SELECT "name","no" FROM "CoworkerFile" WHERE "jobId" = $1`, j!.id)).map((f) => [f.name, f.no]), [['walk.txt', 1]])
})

test('two presses at once make one trial', { skip }, async () => {
  const w = await world()
  await w.past('Make the snag list for the ground floor')
  const id = await w.draft()
  const at = w.now()
  const r = await Promise.all([startTrial(t.db, asha, id, null, at), startTrial(t.db, asha, id, null, at)])
  assert.deepEqual(r.map((x) => (x.ok ? 'ok' : x.why)).sort(), ['already-running', 'ok'])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "mode" = 'trial'`)).length, 1)
})
