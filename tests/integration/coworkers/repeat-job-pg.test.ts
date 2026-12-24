// "Do the same for project B": every value of the first time is asked, and not one word of the first client goes along.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { planTool } from '../../../lib/coworkers/plan'
import { repeatForm, repeatJob, type RepeatInput } from '../../../lib/coworkers/repeat-job'
import { Skills } from '../../../lib/coworkers/skills'
import { startJob } from '../../../lib/coworkers/start'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'zoya' }]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, name, org] of [['asha', 'Asha Patil', 'firm-a'], ['ravi', 'Ravi Shah', 'firm-a'], ['zoya', 'Zoya Khan', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$4,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@example.com`, name)
  for (const [id, name] of [['p1', 'Lake House'], ['p2', 'North Block']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,'firm-a',$2,'ACTIVE','MEDIUM','asha',now())`, id, name)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const table of ['CoworkerSkillUse', 'CoworkerNote', 'CoworkerSkill']) await t.q(`DELETE FROM "${table}"`) })

const GOAL = 'Write a letter to Meera Joshi about the delay at Lake House until 5 January 2027. Mention the bill of Rs 4,50,000 and order Q-184. Dear Meera, keep it friendly.'
const NEXT: Record<string, string> = { 'Meera Joshi': 'Kiran Rao', 'Lake House': 'North Block', '5 January 2027': '9 March 2027', 'Rs 4,50,000': 'Rs 80,000', 'Q-184': 'Q-201', Meera: 'Kiran' }
const FIRST = /meera|joshi|lake|184|4,50,000|january|marble/i
const PLAN = { steps: [{ what: 'Look up what Meera Joshi was told about Lake House' }, { what: 'Read the bill of Marble Mart of 12 December' }, { what: 'Write the letter in plain words', check: 'The amount is Rs 4,50,000' }, { what: 'Check every name and date' }] }
const writes: Script = (h) => (h.turn === 1 ? [['plan.set', PLAN]] : 'The letter to Meera Joshi of Marble Mart is written.')
const world = async (script: Script = writes) => {
  const w = await makeWorld(t, script, { more: () => [planTool(t.db)] })
  const now = () => new Date((w.s.clock.ms += 1000))
  const first = async (goal = GOAL, over: Partial<Parameters<typeof startJob>[2]> = {}, who = asha): Promise<string> => {
    const r = await t.db.tx((q) => startJob(q, who, { goal, coworkerId: 'w03', modelId: 'qwen', projectId: 'p1', ...over }, now()))
    assert.ok(r.ok, JSON.stringify(r))
    await w.drain()
    assert.equal((await w.row(r.id)).status, 'done')
    return r.id
  }
  const form = (id: string, who = asha) => t.db.tx((q) => repeatForm(q, who, id))
  const again = (id: string, a: RepeatInput, who = asha) => t.db.tx((q) => repeatJob(q, who, id, a, now()))
  const filled = async (id: string, to: Record<string, string> = NEXT): Promise<Array<{ was: string; now: string }>> => (await form(id))!.values.map((v) => ({ was: v.was, now: to[v.was] ?? v.was }))
  const row = async (id: string) => (await t.q<{ goal: string; method: string | null; projectId: string | null; skillId: string | null; label: number; sawOutsideText: boolean; answer: string | null; coworkerId: string; planFirst: string | null }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
  return { ...w, now, first, form, again, filled, full: row }
}

test('the form asks for every value of the first time, and only its owner sees it', { skip }, async () => {
  const w = await world()
  const id = await w.first()
  const f = (await w.form(id))!
  assert.deepEqual(f.values.map((v) => `${v.kind}: ${v.was}`), ['name: Meera Joshi', 'project: Lake House', 'date: 5 January 2027', 'amount: Rs 4,50,000', 'number: Q-184', 'name: Meera'])
  assert.deepEqual([f.project, f.skill, f.files], ['Lake House', null, 0])
  for (const who of [ravi, zoya]) { assert.equal(await w.form(id, who), null); assert.deepEqual(await w.again(id, { values: [] }, who), { ok: false, why: 'not-found' }) }
})

test('the letter again for another client: not one word of the first client stands in the new job', { skip }, async () => {
  const w = await world()
  const id = await w.first()
  const from = w.heard.length
  const r = await w.again(id, { values: await w.filled(id), projectId: 'p2' })
  assert.ok(r.ok, JSON.stringify(r))
  await w.drain()
  const j = await w.full(r.id)
  assert.equal(j.goal, 'Write a letter to Kiran Rao about the delay at North Block until 9 March 2027. Mention the bill of Rs 80,000 and order Q-201. Dear Kiran, keep it friendly.')
  assert.doesNotMatch(`${j.goal}\n${j.method}`, FIRST)
  assert.match(j.method!, /1\. Look up what Kiran Rao was told about North Block\n2\. [^\n]*…[^\n]*\n3\. Write the letter in plain words \(check: The amount is Rs 80,000\)\n4\. Check every name and date/)
  // What the model really read, up to its own words of this run.
  const heard = w.heard[from]!
  assert.match(heard.brief, /Kiran Rao/)
  assert.doesNotMatch(heard.brief, FIRST)
  assert.equal(j.projectId, 'p2')
})

test('every value must be answered; "the same" is an answer; nothing is guessed', { skip }, async () => {
  const w = await world()
  const id = await w.first()
  const all = await w.filled(id)
  assert.deepEqual(await w.again(id, { values: all.filter((v) => v.was !== 'Q-184').map((v) => (v.was === 'Meera' ? { ...v, now: '  ' } : v)) }), { ok: false, why: 'values-missing', which: ['Q-184', 'Meera'] })
  assert.deepEqual(await w.again(id, { values: [] }), { ok: false, why: 'values-missing', which: all.map((v) => v.was) })
  const same = await w.again(id, { values: all.map((v) => ({ was: v.was, now: v.was })) })
  assert.ok(same.ok)
  assert.equal((await w.full(same.id)).goal, GOAL)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJob"`)).length, 2)
})

test('a name code cannot see is marked by the person; an old word that is left stops the start', { skip }, async () => {
  const w = await world()
  const id = await w.first('मीरा जोशी को लेक हाउस के बारे में पत्र लिखो, कुल Rs 4,50,000')
  assert.deepEqual((await w.form(id))!.values.map((v) => v.was), ['Rs 4,50,000'])
  const r = await w.again(id, { values: [{ was: 'Rs 4,50,000', now: 'Rs 9' }, { was: 'मीरा जोशी', now: 'किरण राव' }, { was: 'लेक हाउस', now: 'नॉर्थ ब्लॉक' }] })
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal((await w.full(r.id)).goal, 'किरण राव को नॉर्थ ब्लॉक के बारे में पत्र लिखो, कुल Rs 9')
  const two = await w.first('Write to Meera Joshi. Use what joshi said last time.')
  assert.deepEqual(await w.again(two, { values: [{ was: 'Meera Joshi', now: 'Kiran Rao' }] }), { ok: false, why: 'old-value-left', which: ['Joshi'] })
})

test('the answer, the files and the facts of the first job stay where they are', { skip }, async () => {
  const w = await world()
  const id = await w.first()
  await t.q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","name","type","size","sha256","bytes","createdAt","no") VALUES ('f-1','firm-a','asha',$1,'person','meera.pdf','application/pdf',1,repeat('a',64),'x'::bytea,now(),1)`, id)
  assert.equal((await w.form(id))!.files, 1, 'the page can ask for the new file')
  const r = await w.again(id, { values: await w.filled(id) })
  assert.ok(r.ok)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerFile" WHERE "jobId" = $1`, r.id)).length, 0)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "jobId" = $1`, r.id)).length, 0)
  assert.equal((await w.full(r.id)).answer, null)
})

test('a job done by a skill keeps the skill in its newest version, and asks its blanks', { skip }, async () => {
  const w = await world()
  const skills = new Skills({ db: t.db, now: () => w.s.clock.ms })
  const write = async (steps: string): Promise<string> => { w.s.clock.ms += 1000; const r = await skills.write(asha, { scope: 'me', name: 'Delay letter', useWhen: 'Work is late', steps }); assert.ok(r.ok, JSON.stringify(r)); return r.id }
  const skillId = await write('Write to {client}. Say when it will be done.')
  assert.deepEqual(await t.db.tx((q) => startJob(q, asha, { goal: 'Write it', coworkerId: 'w03', modelId: 'qwen', projectId: 'p1', skillId }, w.now())), { ok: false, why: 'blanks-open' })
  const id = await w.first('Write the letter for Lake House', { skillId, blanks: { client: 'Meera Joshi' } })
  assert.match((await w.full(id)).method!, /Write to Meera Joshi\./)
  const newest = await write('Write to {client}. Say when it will be done, and say sorry once. Sign as {sign}.')
  assert.deepEqual((await w.form(id))!.values, [{ kind: 'project', was: 'Lake House' }, { kind: 'blank', was: 'client' }, { kind: 'blank', was: 'sign' }])
  const r = await w.again(id, { values: [{ was: 'Lake House', now: 'North Block' }, { was: 'client', now: 'Kiran Rao' }, { was: 'sign', now: 'Asha Patil' }], projectId: 'p2' })
  assert.ok(r.ok, JSON.stringify(r))
  const j = await w.full(r.id)
  assert.equal(j.skillId, newest)
  assert.equal(j.method, 'Delay letter\nWrite to Kiran Rao. Say when it will be done, and say sorry once. Sign as Asha Patil.')
})

test('steps learned from outside text keep the job careful, and a job of another mode is not repeated', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['web.open', { url: 'https://example.com/a' }], ['plan.set', PLAN]] : 'Done.'))
  const id = await w.first(`${GOAL} See https://example.com/a`)
  assert.equal((await w.full(id)).sawOutsideText, true)
  const r = await w.again(id, { values: await w.filled(id) })
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal((await w.full(r.id)).sawOutsideText, true)
  await t.q(`UPDATE "CoworkerJob" SET "mode" = 'trial' WHERE "id" = $1`, id)
  assert.equal(await w.form(id), null)
  await t.q(`UPDATE "CoworkerJob" SET "mode" = NULL, "status" = 'working' WHERE "id" = $1`, id)
  assert.equal(await w.form(id), null, 'not finished yet')
})

test('every value has its kind: a date stays a date, an amount an amount, and the wrong one is named', { skip }, async () => {
  const w = await world()
  const id = await w.first()
  const f = (await w.form(id))!
  assert.deepEqual(f.fields.map((x) => [x.was, x.kind]), [['Meera Joshi', 'text'], ['Lake House', 'text'], ['5 January 2027', 'date'], ['Rs 4,50,000', 'amount'], ['Q-184', 'text'], ['Meera', 'text']])
  const from = await t.q(`SELECT 1 AS x FROM "CoworkerJob"`)
  for (const [was, now] of [['5 January 2027', 'as soon as you can'], ['Rs 4,50,000', 'the usual']] as const) {
    const r = await w.again(id, { values: await w.filled(id, { ...NEXT, [was]: now }), projectId: 'p2' })
    assert.deepEqual(r, { ok: false, why: 'value-does-not-fit', which: [was] })
  }
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJob"`)).length, from.length)
  assert.ok((await w.again(id, { values: await w.filled(id, { ...NEXT, '5 January 2027': '२८ फरवरी 2027' }), projectId: 'p2' })).ok)
})
