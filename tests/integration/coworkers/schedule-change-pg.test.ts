// "Make it nine instead of eight": a coworker changes or ends a repeating job at the person's word, through the gate and the
// card. It stays the same job. Words of a mail, of a page, or of the job's own task change nothing.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { appendRecord } from '../../../lib/coworkers/record'
import { putScheduleFile } from '../../../lib/coworkers/schedule-files'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { askUndo } from '../../../lib/coworkers/undo'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'
import { makeWorld } from './world'

type World = Awaited<ReturnType<typeof makeWorld>>

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerAction', 'CoworkerScheduleFile', 'CoworkerSchedule', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const NOW = Date.parse('2026-12-22T06:00:00Z')
const GOAL = 'Look at the tender page of Punjab'
const sch = (now = NOW): Schedules => new Schedules({ db: r.t.db, now: () => now })
const make = async (over: object = {}, u: User = 'asha'): Promise<string> => {
  const s = await sch().create(whoIs(u), { kind: 'job', goal: GOAL, coworkerId: 'w01', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '08:00' }, needsComputer: false, extras: { ...NO_EXTRAS, times: 7, ...over } })
  assert.ok(s.ok, JSON.stringify(s)); return s.id
}
const get = async (id: string, u: User = 'asha'): Promise<ScheduleView> => (await sch().list(whoIs(u))).find((s) => s.id === id)!
interface Step { id: string; status: string; reason: string | null; summary: string; notes: Array<{ text: string }> | null; wayBack: unknown }
/** The person says `words`; the coworker asks for `action`. */
async function talk(words: string, action: 'change' | 'end', args: object, o: { yes?: boolean; startedBy?: string } = {}): Promise<{ w: World; step: Step }> {
  const own = (now: () => number) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db })
  const w = await makeWorld(r.t, (h) => (h.coworker === 'aside' ? 'Tenders' : h.turn === 1 ? [[`schedules.${action}`, args]] : 'It is done.'), { more: (now) => own(now).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
  const { jobId } = await w.job(words)
  await r.t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: o.startedBy ?? 'job-started', jobId, actorId: 'asha', summary: 'x' }, new Date(NOW)))
  await w.drain()
  const read = async (): Promise<Step> => (await r.t.q<Step>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = $2 AND "undoes" IS NULL`, jobId, action))[0]!
  const first = await read()
  if (o.yes === false || first.status !== 'waiting') return { w, step: first }
  await w.sayYes(); await w.drain()
  return { w, step: await read() }
}
const back = async (w: World, id: string): Promise<string> => { const u = await askUndo(r.t.db, whoIs('asha'), id, new Date(w.s.clock.ms)); assert.ok(u.ok, JSON.stringify(u)); await w.sayYes(); await w.drain(); return (await r.t.q<{ status: string }>(`SELECT "status" FROM "CoworkerAction" WHERE "id" = $1`, u.id))[0]!.status }

test('another time and another task, on one card with the old and the new: the same job, its notes stay, and it can be taken back', { skip }, async () => {
  const id = await make({ mode: 'watch' })
  await r.t.q(`UPDATE "CoworkerSchedule" SET "notes" = 'Seen: tender 14' WHERE "id" = $1`, id)
  const before = await get(id)
  const words = 'Move the tender job to 9 and also look at Haryana'
  const args = { schedule: { id, goal: GOAL }, goal: `${GOAL} and of Haryana`, rule: { every: 'day', time: '09:00' }, said: [words] }
  const card = await talk(words, 'change', args, { yes: false })
  assert.equal(card.step.status, 'waiting', card.step.reason ?? '')
  assert.match(card.step.summary, /Change "Look at the tender page of Punjab"\. From now on: Every day at 9 am\. New task: .*Haryana/)
  assert.match(JSON.stringify(card.step.notes), /Until now: Every day at 8 am.*The task until now: Look at the tender page of Punjab.*Its notes and its runs stay/)
  assert.deepEqual(await get(id), before, 'nothing before the yes')
  await card.w.sayYes(); await card.w.drain()
  const now = await get(id)
  assert.deepEqual([now.goal, now.when, now.extras.mode, now.extras.times, now.nextAt?.toISOString()], [`${GOAL} and of Haryana`, 'Every day at 9 am', 'watch', 7, '2026-12-23T03:30:00.000Z'])
  const [row] = await r.t.q<{ notes: string }>(`SELECT "notes" FROM "CoworkerSchedule" WHERE "id" = $1`, id)
  assert.equal(row!.notes, 'Seen: tender 14')
  assert.equal((await sch().list(whoIs('asha'))).length, 1)
  assert.equal(await back(card.w, card.step.id), 'done')
  const again = await get(id)
  assert.deepEqual([again.goal, again.when, again.extras, again.nextAt], [before.goal, before.when, before.extras, before.nextAt])
})

test('settings: only what is named changes, another falls away, each proven by the person’s words', { skip }, async () => {
  const id = await make({ endsOn: '2027-01-31', quiet: { from: '21:00', to: '07:00' } })
  const words = 'Let it run until 28 February 2027, and forget the quiet hours'
  const ok = await talk(words, 'change', { schedule: { id, goal: GOAL }, settings: { lastDay: '2027-02-28', said: ['until 28 February 2027'] }, without: ['quiet'], said: [words] })
  assert.equal(ok.step.status, 'done', ok.step.reason ?? '')
  assert.match(ok.step.summary, /Last day: 28 February 2027\. No longer: its quiet hours|Last day: .*No longer: its quiet hours/)
  const s = await get(id)
  assert.deepEqual([s.extras.endsOn, s.extras.quiet, s.extras.times, s.when], ['2027-02-28', null, 7, 'Every day at 8 am'])
  const bad = await talk(words, 'change', { schedule: { id, goal: GOAL }, settings: { lastDay: '2027-03-31', said: ['until 28 February 2027'] }, said: [words] })
  assert.match(bad.step.reason!, /the-last-day-is-not-in-their-words/)
})

test('words nobody said, another hour, the job’s own task, nothing new, somebody else’s job: no card and no change', { skip }, async () => {
  const id = await make()
  const [mine, theirs] = [{ id, goal: GOAL }, { id: await make({}, 'ravi'), goal: GOAL }]
  const nine = { every: 'day', time: '09:00' }
  for (const [words, action, args, why, o] of [
    ['Read the page', 'change', { schedule: mine, rule: nine, said: ['change the job to 9'] }, /the-person-did-not-write/, {}],
    ['Make it 9', 'change', { schedule: mine, rule: { every: 'day', time: '10:00' }, said: ['Make it 9'] }, /their-words-name-another-time/, {}],
    ['Make it 9', 'change', { schedule: mine, rule: nine, said: ['Make it 9'] }, /the-person-did-not-write/, { startedBy: 'job-started-by-schedule' }],
    ['Make it 9', 'change', { schedule: mine, rule: nine, said: ['Make it 9'] }, /the-person-did-not-write/, { startedBy: 'job-started-by-mail' }],
    ['Make it 8', 'change', { schedule: mine, rule: { every: 'day', time: '08:00' }, said: ['Make it 8'] }, /nothing-changes/, {}],
    ['Make it 9', 'change', { schedule: theirs, rule: nine, said: ['Make it 9'] }, /not-found/, {}],
    ['Make it 9', 'change', { schedule: { id, goal: 'Another task' }, rule: nine, said: ['Make it 9'] }, /name-does-not-match/, {}],
    ['Stop the tender job', 'end', { schedule: { id, goal: 'Another task' }, said: ['Stop the tender job'] }, /name-does-not-match/, {}],
    ['Stop the tender job', 'end', { schedule: theirs, said: ['Stop the tender job'] }, /not-found/, {}],
    ['Look at the tender job', 'end', { schedule: mine, said: ['Look at the tender job'] }, /do not ask for its end/, {}],
    ["Don't stop the tender job", 'end', { schedule: mine, said: ["Don't stop the tender job"] }, /do not ask for its end/, {}],
    ['Read this', 'end', { schedule: mine, said: ['Stop the tender job'] }, /the-person-did-not-write/, {}],
  ] as const) {
    // No card at all: the person is never asked about something that cannot be right.
    const { step } = await talk(words, action, args, { ...o, yes: false })
    assert.equal(step.status, 'failed', words)
    assert.match(step.reason!, why, words)
  }
  assert.deepEqual([(await get(id)).when, (await get(id)).status, (await get(theirs.id, 'ravi')).when], ['Every day at 8 am', 'on', 'Every day at 8 am'])
})

test('a helper of a coworker may neither change nor end one: it never read the person’s words', { skip }, async () => {
  const id = await make()
  for (const [j, parent] of [['lead', null], ['help', 'lead']]) await r.t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","modelId","status","parentJobId","createdAt","updatedAt","deadlineAt") VALUES ($1,'firm-a','asha','w01','Stop the tender job','qwen','planning',$2,now(),now(),now() + interval '1 day')`, j, parent)
  const actions = ownTools({ notes: new Notes({ db: r.t.db }), schedules: sch(), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db }).find((x) => x.id === 'schedules')!.actions
  const c = { orgId: 'firm-a', userId: 'asha', jobId: 'help', coworkerId: 'w01', projectId: null, now: new Date(NOW) }
  const said = ['Stop the tender job']
  for (const [name, more] of [['change', { rule: { every: 'day', time: '09:00' } }], ['end', {}]] as const) assert.match((await actions[name]!.before!({ schedule: { id, goal: GOAL }, said, ...more } as never, c as never)).stop!, /only the coworker that leads the job/, name)
})

test('one that has ended, and a watched page, are not changed by a coworker', { skip }, async () => {
  const id = await make()
  const nine = { schedule: { id, goal: GOAL }, rule: { every: 'day', time: '09:00' }, said: ['Make it 9'] }
  await r.t.q(`UPDATE "CoworkerSchedule" SET "status" = 'ended', "nextAt" = NULL WHERE "id" = $1`, id)
  assert.match((await talk('Make it 9', 'change', nine)).step.reason!, /it-has-ended/)
  await r.t.q(`UPDATE "CoworkerSchedule" SET "status" = 'on', "kind" = 'page' WHERE "id" = $1`, id)
  assert.match((await talk('Make it 9', 'change', nine)).step.reason!, /only its page can change this one/)
  assert.equal((await get(id)).when, 'Every day at 8 am')
})

test('it is ended at the person’s word, in Hindi too, and goes on when that is taken back', { skip }, async () => {
  for (const words of ['Stop the tender job', 'Tender wala kaam band kar do', 'यह काम बंद कर दो', 'I no longer need it, cancel it']) {
    const id = await make()
    const { w, step } = await talk(words, 'end', { schedule: { id, goal: GOAL }, said: [words] })
    assert.equal(step.status, 'done', `${words}: ${step.reason}`)
    assert.deepEqual([(await get(id)).status, (await get(id)).nextAt], ['ended', null])
    assert.equal(await sch(NOW + 3 * 86_400_000).startDue(), 0)
    assert.equal(await back(w, step.id), 'done', words)
    const s = await get(id)
    assert.deepEqual([s.status, s.when, s.extras.times, s.nextAt?.toISOString()], ['on', 'Every day at 8 am', 7, '2026-12-23T02:30:00.000Z'], words)
    await r.t.q(`DELETE FROM "CoworkerSchedule"`)
  }
})

test('a paused one stays paused, and what the person changed since is not wiped by a take-back', { skip }, async () => {
  const id = await make()
  await sch().turn(whoIs('asha'), id, false)
  const { w, step } = await talk('Make it 9', 'change', { schedule: { id, goal: GOAL }, rule: { every: 'day', time: '09:00' }, said: ['Make it 9'] })
  assert.deepEqual([step.status, (await get(id)).status, (await get(id)).nextAt], ['done', 'paused', null])
  await r.ok(r.post('asha', 'schedules/change', { id, change: { rule: { every: 'day', time: '11:00' } } }))
  assert.equal(await back(w, step.id), 'failed')
  assert.equal((await get(id)).when, 'Every day at 11 am')
})

test('a file of the talk goes with every run; one with the same name is replaced, says the card, and then nothing is promised', { skip }, async () => {
  const id = await make()
  await r.t.db.tx((q) => putScheduleFile(q, whoIs('asha'), id, 'list.txt', Buffer.from('old'), new Date(NOW)))
  const run = async (name: string): Promise<Step> => {
    const own = (now: () => number) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db })
    const words = 'Use this list from now on'
    const w = await makeWorld(r.t, (h) => (h.coworker === 'aside' ? 'List' : h.turn === 1 ? [['schedules.change', { schedule: { id, goal: GOAL }, files: [{ file: 'f1', name }], said: [words] }]] : 'It is done.'), { more: (now) => own(now).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
    const { jobId } = await w.job(words)
    await r.t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: 'job-started', jobId, actorId: 'asha', summary: 'x' }, new Date(NOW)))
    await r.t.q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","type","name","size","sha256","bytes","no","createdAt") VALUES ($1,'firm-a','asha',$1,'person','txt',$2,3,$3,$4,1,now())`, jobId, name, 'a'.repeat(64), Buffer.from('new'))
    await w.drain(); await w.sayYes(); await w.drain()
    return (await r.t.q<Step>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = 'change'`, jobId))[0]!
  }
  const added = await run('rates.txt')
  assert.equal(added.status, 'done', added.reason ?? '')
  assert.deepEqual((await get(id)).files, ['list.txt', 'rates.txt'])
  assert.ok(added.wayBack)
  const over = await run('list.txt')
  assert.match(JSON.stringify(over.notes), /list\.txt takes the place of the file with this name/)
  assert.deepEqual([over.status, over.wayBack, (await get(id)).files], ['done', null, ['list.txt', 'rates.txt']])
})
