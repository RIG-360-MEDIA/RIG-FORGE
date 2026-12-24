// A skill the person accepts or changes while a job is going on: the job hears it once, at a fixed place of its talk.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { proposals } from '../../../lib/coworkers/skill-book'
import { tellOpenJobs } from '../../../lib/coworkers/skill-news'
import { skillFor, Skills } from '../../../lib/coworkers/skills'
import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, boss] = ['asha', 'ravi', 'boss'].map((userId) => ({ orgId: 'firm-a', userId }))
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  for (const [id, role] of [['asha', 'EMPLOYEE'], ['ravi', 'EMPLOYEE'], ['boss', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$1 || '@example.com','x',$2::"Role",false,now())`, id, role)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const table of ['CoworkerSkillUse', 'CoworkerNote', 'CoworkerSkill']) await t.q(`DELETE FROM "${table}"`) })

const GOAL = 'Compare the rates of the three quotes'
const STEPS = '1. Read every quote to the end.\n2. Put GST on its own line.\n3. Check every total again.'
const SKILL = { scope: 'me' as const, name: 'Compare rates', useWhen: 'Compare the rates of two or more quotes', steps: STEPS }

const world = async (script: Script) => {
  const w = await makeWorld(t, script, { more: (now) => ownTools({ db: t.db, notes: new Notes({ db: t.db, now }), schedules: new Schedules({ db: t.db, now }), skills: new Skills({ db: t.db, now }), mates: new Mates({ db: t.db, now }) }) })
  const skills = new Skills({ db: t.db, now: () => w.s.clock.ms })
  const news = () => t.q<{ jobId: string; text: string; turn: number | null }>(`SELECT * FROM "CoworkerMessage" WHERE "role" = 'news' ORDER BY "seq"`)
  const write = async (steps = STEPS, who = asha, scope: 'me' | 'firm' = 'me') => { const r = await skills.write(who, { ...SKILL, scope, steps }); assert.ok(r.ok); return r.id }
  return { ...w, skills, news, write }
}

test('accepted in the middle of a job: one message, the same again when the worker starts it anew, and it can be read', { skip }, async () => {
  let w!: Awaited<ReturnType<typeof world>>
  let made = ''
  w = await world(async (h) => {
    if (h.coworker === 'aside') return ''
    if (h.turn === 1) { made = await w.write(); return [['files.list', {}]] }
    if (h.turn === 2) return [['skills.read', { skill: { id: made, name: 'Compare rates' } }]]
    return 'Compared.'
  })
  const j = await w.job(GOAL)
  const other = await w.job('Water the plants in the lobby')
  const ofRavi = await w.job(GOAL, { userId: 'ravi' })
  await w.drain()
  const news = await w.news()
  assert.deepEqual(news.map((n) => n.jobId), [j.jobId], 'only the job it fits, only of the one who accepted it')
  const mine = w.heard.filter((h) => h.goal === GOAL && h.coworker !== 'aside')
  assert.ok(!mine[0]!.all.includes('has just accepted'))
  assert.match(mine[1]!.all, /has just accepted a new written way of working:\n<data[^]*Compare rates[^]*read it with skills__read/)
  assert.match(mine[2]!.last, /GST on its own line/)
  assert.ok(![other.jobId, ofRavi.jobId].includes(news[0]!.jobId))
  // Started anew from the beginning: every word it was told is the same.
  const before = mine.length
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'queued', "answer" = NULL WHERE "id" = $1`, j.jobId)
  await w.drain()
  assert.equal(w.heard.filter((h) => h.goal === GOAL && h.coworker !== 'aside').length, before)
  assert.deepEqual([w.drifted, (await w.news()).length], [[], 1])
})

test('a skill the job has read is changed: it hears the whole difference, a big one it reads again', { skip }, async () => {
  let w!: Awaited<ReturnType<typeof world>>
  let first = ''
  w = await world(async (h) => {
    if (h.coworker === 'aside') return ''
    if (h.turn === 1) return [['skills.read', { skill: { id: first, name: 'Compare rates' } }]]
    if (h.turn === 2) { await w.write(STEPS.replace('on its own line', 'on its own line with the rate')); return [['files.list', {}]] }
    if (h.turn === 3) { await w.write(Array.from({ length: 60 }, (_, i) => `${i + 1}. Look at row ${i} of the table and write down its rate and unit.`).join('\n')); return [['odd.look', {}]] }
    return 'Compared.'
  })
  first = await w.write()
  await w.job(GOAL)
  await w.drain()
  const [small, big] = await w.news()
  assert.match(small!.text, /changed the way of working <data[^]*Compare rates[^]*What is new in it:\n<data[^]*"now":"2\. Put GST on its own line with the rate\.","was":"2\. Put GST on its own line\."/)
  assert.ok(!small!.text.includes('Read every quote'), 'only what changed')
  assert.match(big!.text, /Read it again with skills__read/)
  assert.ok(big!.text.length < 600)
})

test('jobs that ended, that did not begin, that write a skill, and the job that proposed it hear nothing', { skip }, async () => {
  const w = await world(() => 'Done.')
  const jobs = [await w.job(GOAL), await w.job(GOAL), await w.job(GOAL), await w.job(GOAL), await w.job(GOAL)].map((j) => j.jobId)
  const set = (id: string, sql: string) => t.q(`UPDATE "CoworkerJob" SET ${sql} WHERE "id" = $1`, id)
  await set(jobs[0]!, `"status" = 'done', "offered" = '[]'::jsonb`)
  await set(jobs[2]!, `"status" = 'waiting', "offered" = '[]'::jsonb, "standing" = '{"kind":"learn"}'::jsonb`)
  await set(jobs[3]!, `"status" = 'waiting', "offered" = '[]'::jsonb`)
  await set(jobs[4]!, `"status" = 'waiting', "offered" = '[]'::jsonb`)
  const r = await w.skills.fromCoworker({ ...asha, jobId: jobs[3]! }, SKILL)
  assert.ok(r.ok)
  assert.deepEqual(await w.news(), [], 'a proposal is not news')
  assert.ok((await w.skills.own.answer(asha, r.id, true, STEPS)).ok)
  assert.deepEqual((await w.news()).map((n) => n.jobId), [jobs[4]])
})

test('the firm’s skill is told to the open jobs of the admin who took it, not to everybody’s', { skip }, async () => {
  const w = await world(() => 'Done.')
  const [a, b] = [await w.job(GOAL), await w.job(GOAL, { userId: 'boss' })]
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "offered" = '[]'::jsonb`)
  await w.write(STEPS, boss, 'firm')
  assert.deepEqual((await w.news()).map((n) => n.jobId), [b.jobId])
  assert.ok(a.jobId !== b.jobId)
})

test('on a model outside the firm a job hears only of a skill that is no more private than the job itself', { skip }, async () => {
  const w = await world(() => 'Done.')
  const id = await w.write()
  const j = await w.job(GOAL)
  const s = (await t.db.tx((q) => skillFor(q, asha, id)))!
  const tell = async (own: boolean, job: number): Promise<number> => {
    await t.q(`UPDATE "CoworkerModel" SET "isPrivate" = $1, "address" = 'https://x' WHERE "id" = 'qwen'`, own)
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "offered" = '[]'::jsonb, "label" = $2::smallint WHERE "id" = $1`, j.jobId, job)
    return t.db.tx((q) => tellOpenJobs(q, asha, { ...s, label: 'private' }, new Date(w.s.clock.ms)))
  }
  assert.deepEqual([await tell(false, 1), (await w.news()).length], [0, 0])
  assert.equal(await tell(true, 1), 1, 'the firm’s own model may hear it')
  assert.equal((await t.q<{ label: number }>(`SELECT "label" FROM "CoworkerJob" WHERE "id" = $1`, j.jobId))[0]!.label, 2, 'and the job is private from then on')
  assert.equal(await tell(false, 2), 1, 'the job is as private')
})

test('what stands on the card: tools its coworker does not have', { skip }, async () => {
  const w = await world(() => 'Done.')
  const j = await w.job('x', { coworkerId: 'w07' })
  const steps = '1. Read the mail with mail.read.\n2. Draw it with nonsense.tool.\n3. Send it with mail__fly and check it again.'
  const r = await w.skills.fromCoworker({ ...asha, jobId: j.jobId }, { ...SKILL, steps })
  assert.ok(r.ok)
  const [p] = await t.db.tx((q) => proposals(q, asha))
  assert.ok(p!.hints.some((h) => h.startsWith('It names mail.read, mail__fly, which this coworker does not have')), JSON.stringify(p!.hints))
  assert.ok(p!.hints.every((h) => !h.includes('nonsense')), 'a word with a dot is not a tool')
  assert.deepEqual(await t.db.tx((q) => proposals(q, ravi)), [])
})
