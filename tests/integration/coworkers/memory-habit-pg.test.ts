// M10: the person says no to a draft and takes the next one. After the second time the same change is asked about once.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { memoryCare } from '../../../lib/coworkers/memory-care'
import { Habits } from '../../../lib/coworkers/memory-habit'
import { Notes } from '../../../lib/coworkers/notes'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['boss', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, id === 'boss' ? 'ADMIN' : 'EMPLOYEE')
  for (const [id, lead] of [['p1', 'asha'], ['p2', 'boss']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","leadId","status","priority","updatedAt") VALUES ($1,'firm-a',$2,$3,'ACTIVE','MEDIUM',now())`, id, id === 'p1' ? 'Lotus School' : 'Neem Tower', lead)
  await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ('m1','firm-a','asha','p2')`)
})
after(async () => { if (!skip) await t.close() })

const REST = 'We have finished the drawings for the second floor. Please send your remarks soon so that we can begin.'
const make = async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerHabit', 'CoworkerPerson']) await t.q(`DELETE FROM "${table}"`)
  let drafts: string[] = []
  const w = await makeWorld(t, (h) => (h.turn <= drafts.length ? [['mail.send', { to: 'client@example.com', text: drafts[h.turn - 1]! }]] : 'Sent.'))
  const notes = new Notes({ db: t.db, now: () => w.s.clock.ms })
  const care = memoryCare({ db: t.db, now: () => w.s.clock.ms })
  /** Every draft but the last gets a no. */
  const letter = async (texts: string[], over: { projectId: string | null } = { projectId: null }): Promise<string> => {
    drafts = texts
    const j = await w.job('Write to the client', over)
    for (const _ of texts.slice(1)) {
      await w.drain()
      const [a] = await w.waiting()
      assert.equal((await w.approvals.reject('firm-a', 'asha', a!.id, 'not like this')).ok, true)
      await w.main.wakeAfterAnswer(a!.organizationId, a!.id)
    }
    await w.drain()
    await w.sayYes()
    await w.drain()
    assert.equal((await w.row(j.jobId)).status, 'done')
    w.s.clock.ms += 1000
    await care()
    return j.jobId
  }
  return { w, notes, care, letter, habits: new Habits({ db: t.db, notes }) }
}
const dear = (body = REST): string => `Dear Sir,\n\n${body}\n\nRegards,\nAsha`
const namaste = (body = REST): string => `Namaste,\n\n${body}\n\nRegards,\nAsha`

test('asked after the second time, in plain words, only to this person; yes makes a rule that the next job reads', { skip }, async () => {
  const x = await make()
  await x.letter([dear(), namaste()])
  assert.deepEqual(await x.habits.list(asha), [], 'once may be a mood')
  await x.care()
  await t.q(`UPDATE "CoworkerJobCard" SET "habitsAt" = NULL`)
  await x.care()
  assert.deepEqual(await x.habits.list(asha), [], 'the same draft read again is still one draft')
  const second = await x.letter([dear(), dear('Shorter?'), namaste('The drawings of the third floor are ready. Please look at them.')])
  const [h, ...others] = await x.habits.list(asha)
  assert.deepEqual([h!.question, h!.rule, h!.jobId, h!.project, others.length], ['Two times you had the greeting "Dear Sir" changed to "Namaste" in emails. Always do this?', 'Begin emails with "Namaste", not with "Dear Sir".', second, null, 0])
  for (const who of [boss, zoya]) {
    assert.deepEqual(await x.habits.list(who), [])
    assert.equal((await x.habits.answer(who, h!.id, 'yes')).ok, false)
  }
  assert.equal((await x.notes.list(asha)).length, 0, 'nothing is a rule before the yes')
  const both = await Promise.all([x.habits.answer(asha, h!.id, 'yes'), x.habits.answer(asha, h!.id, 'yes')])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], 'pressed twice at once')
  const [n] = await x.notes.list(asha)
  assert.deepEqual([n!.topic, n!.text, n!.always, n!.scope], ['Greeting in emails', 'Begin emails with "Namaste", not with "Dear Sir".', true, 'me'])
  assert.deepEqual(await x.habits.list(asha), [])
  await x.letter(['Hello, the plan is ready.'])
  assert.match(x.w.heard.at(-1)!.brief, /Begin emails with "Namaste"/)
})

test('a no is final; the other way round starts the count again; a draft for someone else is no new version', { skip }, async () => {
  const x = await make()
  await x.letter([dear(), namaste()])
  await x.letter([namaste(), dear()])
  await x.letter([dear(), namaste()])
  assert.deepEqual(await x.habits.list(asha), [], 'they went back and forth')
  await x.letter([dear(), namaste()])
  const [h] = await x.habits.list(asha)
  assert.equal((await x.habits.answer(asha, h!.id, 'no')).ok, true)
  for (let i = 0; i < 3; i++) await x.letter([dear(), namaste()])
  assert.deepEqual([await x.habits.list(asha), await x.notes.list(asha)], [[], []])
  assert.equal((await x.habits.answer(asha, h!.id, 'yes')).ok, false)
})

test('a rule for the project is only offered to the one who leads it, and only when both drafts were for it', { skip }, async () => {
  const x = await make()
  await x.letter([dear(), namaste()], { projectId: 'p1' })
  await x.letter([dear(), namaste()], { projectId: 'p1' })
  const [h] = await x.habits.list(asha)
  assert.deepEqual(h!.project, { id: 'p1', name: 'Lotus School' })
  assert.equal((await x.habits.answer(asha, h!.id, 'project')).ok, true)
  assert.deepEqual((await x.notes.list(asha)).map((n) => [n.scope, n.projectId, n.always]), [['project', 'p1', true]])

  const y = await make()
  await y.letter([dear(), namaste()], { projectId: 'p2' })
  await y.letter([dear(), namaste()], { projectId: 'p2' })
  const [k] = await y.habits.list(asha)
  assert.equal(k!.project, null, 'someone else leads it')
  assert.deepEqual(await y.habits.answer(asha, k!.id, 'project'), { ok: false, why: 'not-allowed' })
  assert.equal((await y.habits.list(asha)).length, 1, 'still open')
  const z = await make()
  await z.letter([dear(), namaste()], { projectId: 'p1' })
  await z.letter([dear(), namaste()])
  assert.equal((await z.habits.list(asha))[0]!.project, null)
})

test('switched off, forgotten, or no room: nothing is kept behind their back', { skip }, async () => {
  const swap = (w: string): string => `We will ${w} the work on the slab of block two next week and keep the road free.`
  const x = await make()
  await x.notes.setLearning(asha, false)
  for (let i = 0; i < 2; i++) await x.letter([dear(), namaste()])
  assert.deepEqual(await t.q(`SELECT * FROM "CoworkerHabit"`), [], 'they do not want learning')
  await x.notes.setLearning(asha, true)
  assert.deepEqual(await x.habits.list(asha), [])

  for (let i = 0; i < 2; i++) await x.letter([swap('commence'), swap('begin')])
  const [h] = await x.habits.list(asha)
  assert.equal(h!.rule, 'In emails, write "begin", not "commence".')
  // Pins are full: it stays open, and the number of letters is told.
  for (let i = 0; i < 2; i++) assert.equal((await x.notes.write(asha, { scope: 'me', projectId: null, topic: `Long rule ${i ? 'on paper' : 'on tiles'}`, text: `${i ? 'paper' : 'tiles'} `.repeat(95).trim(), always: true })).ok, true)
  const full = await x.habits.answer(asha, h!.id, 'yes')
  assert.ok(!full.ok && full.why === 'no-room' && full.free! > 0, JSON.stringify(full))
  assert.equal((await x.habits.list(asha)).length, 1)
  // A note with that word is forgotten: the word goes from here too, and does not come back by way of a draft.
  const n = await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Wording', text: 'Never commence, it sounds stiff' })
  assert.equal(await x.notes.remove(asha, n.ok ? n.id : ''), true)
  assert.deepEqual(await t.q(`SELECT * FROM "CoworkerHabit" WHERE "kind" = 'word'`), [])
})
