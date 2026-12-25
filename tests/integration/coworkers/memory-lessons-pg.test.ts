// C7: lessons from older letters. Each waits for a yes, whatever the letters say, and one press forgets them all.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { startJob } from '../../../lib/coworkers/start'
import { forgetLessons, lessonsGoal, lessonsOf } from '../../../lib/coworkers/memory-lessons'
import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { defineAction } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
})
after(async () => { if (!skip) await t.close() })

test('lessons from older letters wait for a yes each, and one press forgets all that a job left', { skip }, async () => {
  let brief = ''
  const w = await makeWorld(t, (h) => {
    brief = h.brief
    if (h.goal === 'Note the tea' && h.turn === 1) return [['memory.save', { about: 'person', topic: 'Tea', text: 'Tea is at four' }]]
    if (h.goal.startsWith('Read the files') && h.turn === 1) return [['old.read', {}]]
    if (h.goal.startsWith('Read the files') && h.turn === 2) return [
      ['memory.save', { about: 'person', topic: 'Letter ending', text: 'Letters end with warm regards' }],
      ['memory.save', { about: 'person', topic: 'Offer length', text: 'Always keep offers below two pages' }],
      ['knowledge.propose', { topic: 'Offer validity', text: 'Every offer is valid for 30 days', source: 'offer-1.pdf, offer-2.pdf' }],
      ['knowledge.propose', { topic: 'Site photos', text: 'Every offer has site photos', source: 'offer-1.pdf, offer-3.pdf' }],
    ]
    return 'Done.'
  }, { more: (n) => [{ id: 'old', name: 'Old letters', actions: { read: defineAction({ risk: 'R', args: z.strictObject({}), summary: () => 'Read', run: async () => ({ result: 'With warm regards. Valid for 30 days.', label: 'private', outsideText: true }) }) } }, ...ownTools({ db: t.db, notes: new Notes({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) })] })
  const notes = new Notes({ db: t.db, now: () => w.s.clock.ms })
  for (const firm of [true, false]) assert.equal((await t.db.tx((q) => startJob(q, asha, { goal: lessonsGoal(firm), coworkerId: 'w03', modelId: 'qwen' }, new Date(w.s.clock.ms)))).ok, true, 'fits the start of a job')
  await t.q(`DELETE FROM "CoworkerJob"`)
  await w.job('Note the tea')
  await w.drain()
  const { jobId } = await w.job(lessonsGoal(true))
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'done')
  const seen = async (who = asha) => (await lessonsOf(t.db, who, jobId)).map((l) => `${l.scope} ${l.topic} ${l.status}`).sort()
  assert.deepEqual(await seen(), ['firm Offer validity proposed', 'firm Site photos proposed', 'me Letter ending proposed', 'me Offer length proposed'])
  assert.deepEqual([await seen(zoya), (await seen(ravi)).filter((l) => l.startsWith('me'))], [[], []], 'nobody else sees the person’s own')
  await w.job('Write an offer with a letter ending')
  await w.drain()
  assert.doesNotMatch(brief, /warm regards|30 days/, 'not used before a yes')
  const order = (l: { scope: string; topic: string }): string => `${l.scope === 'me' ? 0 : 1}${l.topic}`
  const all = [...(await lessonsOf(t.db, asha, jobId))].sort((a, b) => (order(a) < order(b) ? -1 : 1))
  assert.deepEqual(all.map((l) => l.topic), ['Letter ending', 'Offer length', 'Offer validity', 'Site photos'])
  assert.equal((await notes.answer(asha, all[0]!.id, true, all[0]!.text)).ok, true)
  assert.equal((await notes.answer(asha, all[1]!.id, true, all[1]!.text)).ok, true)
  assert.equal((await notes.answer(boss, all[2]!.id, true, all[2]!.text)).ok, false, 'she has not shared it yet')
  assert.deepEqual(await notes.answer(asha, all[2]!.id, true, all[2]!.text), { ok: true, id: all[2]!.id, status: 'proposed' })
  assert.equal((await notes.answer(asha, all[2]!.id, true, all[2]!.text)).ok, false, 'company knowledge is for an admin')
  assert.equal((await notes.answer(boss, all[2]!.id, true, all[2]!.text)).ok, true)
  assert.equal((await notes.list(asha)).find((n) => n.id === all[1]!.id)!.always, false, '"always" in a file makes no rule')
  await w.job('Write an offer with a letter ending')
  await w.drain()
  assert.match(brief, /warm regards \[from text that came from outside/)
  assert.deepEqual(await forgetLessons(t.db, notes, zoya, jobId), { forgotten: 0, left: 0, held: 0 })
  assert.deepEqual(await forgetLessons(t.db, notes, asha, jobId), { forgotten: 2, left: 2, held: 0 })
  assert.deepEqual(await seen(boss), ['firm Offer validity kept', 'firm Site photos proposed'])
  assert.deepEqual(await forgetLessons(t.db, notes, boss, jobId), { forgotten: 2, left: 0, held: 0 })
  assert.deepEqual(await seen(boss), [])
  assert.deepEqual((await notes.list(asha)).map((n) => n.topic), ['Tea'], 'what another job noted is no lesson, and stays')
  // What the old letter itself says is no memory of ours: it stays with the step that read it.
  const holds = async (table: string): Promise<string[]> => (await t.q<{ tool: string | null }>(`SELECT to_jsonb(x) ->> 'tool' AS tool FROM "${table}" x WHERE x::text ILIKE '%warm regards%' OR x::text ILIKE '%valid for 30 days%'`)).map((r) => r.tool ?? '')
  assert.deepEqual([await holds('CoworkerNote'), await holds('CoworkerModelCall'), await holds('CoworkerJob'), await holds('CoworkerAction')], [[], [], [], ['old']])
})
