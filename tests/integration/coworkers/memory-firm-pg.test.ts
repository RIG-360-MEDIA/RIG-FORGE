// The firm's own rules, repeated after every result and the same on a second run; notes that rest while their app is
// away; and what the program told a job from memory, readable for a check of figures.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { makeCards } from '../../../lib/coworkers/memory-card'
import { FIRM_CHARS } from '../../../lib/coworkers/memory-near'
import { toldFromMemory } from '../../../lib/coworkers/memory-told'
import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import type { ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['boss', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, id === 'boss' ? 'ADMIN' : 'EMPLOYEE')
})
after(async () => { if (!skip) await t.close() })

const own = (n: () => number): ToolDef[] => ownTools({ db: t.db, notes: new Notes({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) })
const world = async (script: Script) => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerSwitch', 'GoogleIntegration']) await t.q(`DELETE FROM "${table}"`)
  const w = await makeWorld(t, script, { more: own })
  return { w, notes: new Notes({ db: t.db, now: () => w.s.clock.ms }), run: async (goal: string, over: object = {}) => { const j = await w.job(goal, over); for (let i = 0; i < 3; i++) { await w.drain(); await w.sayYes() } await w.drain(); return j } }
}
const RULE = 'Every letter carries our reference number'

test('the firm’s rules are told at the start and again after each result, to everyone in the firm, and stay the same for the job', { skip }, async () => {
  const heard: Array<{ brief: string; note: string }> = []
  const x = await world((h) => { heard.push({ brief: h.brief, note: h.note }); return h.turn <= 2 ? [['files.list', {}]] : 'Done.' })
  assert.equal((await x.notes.write(boss, { scope: 'firm', projectId: null, topic: 'Letters', text: RULE, always: true })).ok, true)
  assert.equal((await x.notes.write(asha, { scope: 'firm', projectId: null, topic: 'Mine', text: 'x y z', always: true })).ok, false, 'only an admin')
  await x.run('List the files')
  assert.match(heard[0]!.brief, /Rules of the firm\. Keep them in this job:\n<data>\n- Letters: Every letter/)
  assert.equal(heard[0]!.note, '', 'nothing is repeated before the first result')
  assert.match(heard[1]!.note, /Rules of the firm:\n- Letters: Every letter carries our reference number$/)
  assert.match(heard[2]!.note, /Rules of the firm:/)
  assert.equal(heard[1]!.brief.split(RULE).length, 2, 'once in the first message')

  // It waits for a yes, the rule is changed, and the job is run again from the start: it still reads the old one.
  heard.length = 0
  const y = await makeWorld(t, (h) => { heard.push({ brief: h.brief, note: h.note }); return h.turn === 1 ? [['files.list', {}]] : h.turn === 2 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'Done.' }, { more: own })
  const j = await y.job('List the files again')
  await y.drain()
  await new Notes({ db: t.db }).write(boss, { scope: 'firm', projectId: null, topic: 'Letters', text: 'Letters are blue', always: true })
  await y.sayYes()
  await y.drain()
  assert.deepEqual([(await y.row(j.jobId)).status, (await y.row(j.jobId)).runs], ['done', 2])
  // The last question is the program's own check of the answer.
  assert.deepEqual(heard.map((h) => [/blue/.test(h.brief + h.note), h.brief.includes(RULE), h.note.includes(RULE)]), [[false, true, false], [false, true, true], [false, true, true], [false, true, false]])
  assert.deepEqual(y.drifted, [], 'every question was the same as the first time')
  await y.job('The next job')
  await y.drain()
  assert.match(heard.at(-1)!.brief, /Letters are blue/)
  await y.job('In the other firm', { orgId: 'firm-b', userId: 'zoya' })
  await y.drain()
  assert.doesNotMatch(heard.at(-1)!.brief + heard.at(-1)!.note, /blue|Rules of the firm/)
})

test('the firm’s rules have 600 letters together: the number that is too many is told, and nothing goes out half', { skip }, async () => {
  let note = ''
  const x = await world((h) => { note = h.note; return h.turn === 1 ? [['files.list', {}]] : 'Done.' })
  const rule = (topic: string, n: number) => ({ scope: 'firm' as const, projectId: null, topic, text: 'word '.repeat(n).trim(), always: true })
  assert.equal((await x.notes.write(boss, rule('One', 100))).ok, true)
  x.w.s.clock.ms += 1000
  const two = await x.notes.write(boss, rule('Two', 40))
  assert.deepEqual(two, { ok: false, why: 'no-room', free: (7 + 499 + 1) + (7 + 199 + 1) - FIRM_CHARS })
  assert.equal((await x.notes.write(boss, { ...rule('Two', 40), always: false })).ok, true)
  const id = (await x.notes.list(boss)).find((n) => n.topic === 'Two')!.id
  assert.equal((await x.notes.setAlways(boss, id, true)).ok, false)
  // Rows from before the limit: whole rules only.
  await t.q(`UPDATE "CoworkerNote" SET "always" = true WHERE "id" = $1`, id)
  await x.run('List the files')
  const rules = note.split('Rules of the firm:\n')[1]!
  assert.ok(rules.length <= FIRM_CHARS && rules.startsWith('- One:') && !rules.includes('- Two:'), rules)
})

test('a note made from an app rests while the person has not got that app, and comes back with it', { skip }, async () => {
  let brief = ''
  const x = await world((h) => { brief = h.brief; return h.goal.startsWith('Read') ? (h.turn === 1 ? [['mail.read', { id: '1' }]] : h.turn === 2 ? [['memory.save', { about: 'person', topic: 'Cement supplier', text: 'Buys cement from Alpha Traders' }]] : 'Ok.') : 'Ok.' })
  const google = (scopes: string) => t.q(`INSERT INTO "GoogleIntegration" ("id","organizationId","userId","email","accessToken","refreshToken","expiresAt","scopes") VALUES ('g1','firm-a','asha','a@forge.test','x','x',now(),$1) ON CONFLICT ("userId") DO UPDATE SET "scopes" = $1`, scopes)
  await google('https://www.googleapis.com/auth/gmail.metadata')
  await x.run('Read my mail and note the supplier')
  const n = (await x.notes.list(asha)).find((a) => a.topic === 'Cement supplier')!
  assert.equal(n.status, 'proposed')
  assert.equal((await x.notes.answer(asha, n.id, true, n.text)).ok, true)
  await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Cement brand', text: 'Uses only grey cement' })
  const given = async (): Promise<boolean> => { await x.run('Order cement from the supplier'); assert.match(brief, /grey cement/, 'their own note is always there'); return /Alpha Traders/.test(brief) }
  const found = async (): Promise<number> => (await x.notes.search({ ...asha, projectId: null }, ['me'], 'cement supplier')).filter((f) => f.topic === 'Cement supplier').length
  const rests = async (): Promise<boolean> => (await x.notes.list(asha)).find((a) => a.topic === 'Cement supplier')!.rests
  assert.deepEqual([await given(), await found(), await rests()], [true, 1, false])
  await google('https://www.googleapis.com/auth/drive.file')
  assert.deepEqual([await given(), await found(), await rests()], [false, 0, true], 'mail is no longer allowed')
  await google('https://www.googleapis.com/auth/gmail.send')
  assert.deepEqual([await given(), await found(), await rests()], [true, 1, false])
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','tool','mail','boss',now())`)
  assert.deepEqual([await given(), await found(), await rests()], [false, 0, true], 'switched off by the firm')
  await t.q(`DELETE FROM "CoworkerSwitch"`)
  await t.q(`DELETE FROM "GoogleIntegration"`)
  assert.deepEqual([await given(), await found(), await rests()], [false, 0, true], 'taken away altogether')
})

test('what the program told a job and its helpers from memory can be read by a check, and only inside the firm', { skip }, async () => {
  const x = await world((h) => (h.goal.startsWith('Ask') && h.turn === 1 ? [['team.ask', { coworker: 'w02', task: 'Look up the plot fee' }]] : 'Ok.'))
  await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Survey fee', text: 'The survey fee is 48,500' })
  await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Plot fee', text: 'The plot fee is 91,200' })
  const j = await x.run('Ask about the survey fee')
  assert.match((await t.db.tx((q) => toldFromMemory(q, 'firm-a', j.jobId))).join('\n'), /48,500[^]*91,200/)
  await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Crane rent', text: 'The crane rent is 7,350' })
  x.w.s.clock.ms += 1000
  await say(t.db, asha, j.jobId, 'What is the crane rent?', new Date(x.w.s.clock.ms))
  assert.match((await t.db.tx((q) => toldFromMemory(q, 'firm-a', j.jobId))).join('\n'), /7,350/)
  assert.deepEqual(await t.db.tx((q) => toldFromMemory(q, zoya.orgId, j.jobId)), [])
})

test('a figure that stands in the person’s own note is not called "found nowhere"; one from a coworker’s own note or an older answer is', { skip }, async () => {
  const x = await world((h) => (h.goal.startsWith('Write') && h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'The survey fee is 48,500 rupees, the crane costs 7,350 rupees, the lift costs 91,200 rupees and the drain costs 33,300 rupees.' }]] : 'The lift costs 91,200 rupees.'))
  await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Survey fee', text: 'The survey fee is 48,500 rupees' })
  const crane = await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Crane cost', text: 'The crane costs 7,350 rupees' })
  await t.q(`UPDATE "CoworkerNote" SET "writtenBy" = 'coworker' WHERE "id" = $1`, crane.ok ? crane.id : '')
  await x.run('What does the lift cost?')
  x.w.s.clock.ms += 1000
  await makeCards(t.db)
  const j = await x.w.job('Write to the client. What did we find out last time: survey fee, crane cost, lift, drain?')
  await x.w.drain()
  const [row] = await t.q<{ remembered: string }>(`SELECT "remembered" FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
  assert.match(row!.remembered, /48,500[^]*91,200/, 'it was told all of them')
  assert.match(row!.remembered, /7,350/)
  const [a] = await t.q<{ nowhere: string[] }>(`SELECT "nowhere" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'mail'`, j.jobId)
  assert.deepEqual(a!.nowhere.map((n) => n.replace(/[^\d,]/g, '')).sort(), ['33,300', '7,350', '91,200'])
})
