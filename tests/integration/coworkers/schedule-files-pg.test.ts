// Files that belong to a repeating job, through the page's routes and through a coworker's tool with its card; and the one
// bell when a turn is left out because a card of the last run is still open.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { keep, upload as uploadFile } from '../../../lib/coworkers/files'
import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { SCHEDULE_FILES } from '../../../lib/coworkers/schedule-files'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'
import { makeWorld } from './world'

let r: Routes
let now = Date.parse('2026-12-21T03:00:00Z')
const DAY = 86_400_000
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { now = Date.parse('2026-12-21T03:00:00Z'); if (!skip) for (const x of ['CoworkerAction', 'CoworkerSchedule', 'Notification', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const base = { kind: 'job', goal: 'Fill the price list', coworkerId: 'w03', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }
const s = () => new Schedules({ db: r.t.db, now: () => now })
const make = async (over: object = {}): Promise<string> => (await r.ok<{ id: string }>(r.post('asha', 'schedules', { ...base, ...over }))).id
const put = (u: User, id: string, name: string, text: string | Buffer) => r.post(u, `schedules/files?id=${id}&name=${encodeURIComponent(name)}`, Buffer.from(text))
const names = async (id: string, u: User = 'asha') => (await r.ok<{ files: Array<{ id: string; name: string; size: number }> }>(r.get(u, `schedules/files?id=${id}`))).files
const upload = async (u: User, name: string, text: string): Promise<string> => { const k = await uploadFile(r.t.db, whoIs(u), name, Buffer.from(text), new Date()); assert.ok(k.ok); return k.file.id }
/** Its next turn. */
const due = async (id: string): Promise<string | null> => {
  const [x] = await r.t.q<{ nextAt: Date }>(`SELECT "nextAt" FROM "CoworkerSchedule" WHERE "id" = $1`, id)
  now = x!.nextAt.getTime() + 1000
  const before = await r.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "scheduleId" = $1`, id)
  await s().startDue()
  return (await r.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "scheduleId" = $1`, id)).find((j) => !before.some((b) => b.id === j.id))?.id ?? null
}
const inJob = (job: string) => r.t.q<{ id: string; name: string; bytes: Buffer; no: number; source: string }>(`SELECT * FROM "CoworkerFile" WHERE "jobId" = $1 ORDER BY "no"`, job)
const status = (job: string, to: string, why: string | null = null) => r.t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3 WHERE "id" = $1`, job, to, why)
const bells = () => r.t.q<{ userId: string; title: string; body: string; linkTo: string | null }>(`SELECT * FROM "Notification" ORDER BY "createdAt","id"`)

test('files go with every run, each run has its own copies, and a file changed later changes no run before', { skip }, async () => {
  const id = await make({ files: [await upload('asha', 'मूल्य सूची.csv', 'cement,400'), await upload('asha', 'Form.txt', 'name:')] })
  assert.deepEqual((await r.ok<{ schedules: ScheduleView[] }>(r.get('asha', 'schedules'))).schedules[0]!.files, ['Form.txt', 'मूल्य सूची.csv'])
  const one = (await due(id))!
  assert.deepEqual((await inJob(one)).map((f) => [f.name, f.bytes.toString(), f.no, f.source]), [['Form.txt', 'name:', 1, 'person'], ['मूल्य सूची.csv', 'cement,400', 2, 'person']])
  const [j] = await r.t.q<{ label: number; startLabel: number }>(`SELECT "label" FROM "CoworkerJob" WHERE "id" = $1`, one)
  assert.ok(j!.label >= 2, 'a run with the person’s files is private from its first word')
  await status(one, 'done')
  await r.ok(put('asha', id, 'मूल्य सूची.csv', 'cement,450'))
  assert.equal((await names(id)).length, 2, 'the same name takes the place of the old one')
  const two = (await due(id))!
  assert.equal((await inJob(two))[1]!.bytes.toString(), 'cement,450')
  assert.equal((await inJob(one))[1]!.bytes.toString(), 'cement,400')
  const f = (await names(id))[0]!
  const got = await r.get('asha', `schedules/files/${f.id}`)
  assert.deepEqual([got.status, got.bytes.toString()], [200, 'name:'])
  await r.ok(r.post('asha', 'schedules/files/remove', { id, file: f.id }))
  await status(two, 'done')
  assert.deepEqual((await inJob((await due(id))!)).map((x) => x.name), ['मूल्य सूची.csv'])
  assert.equal((await inJob(one)).length, 2)
})

test('somebody else’s repeating job or file is not there, and nothing is made with one', { skip }, async () => {
  const id = await make()
  await r.ok(put('asha', id, 'a.txt', 'secret'))
  const f = (await names(id))[0]!
  for (const u of ['ravi', 'boss', 'zoya'] as const) {
    assert.deepEqual(await names(id, u), [])
    await r.no(put(u, id, 'b.txt', 'x'), 404, 'not-found')
    await r.no(r.get(u, `schedules/files/${f.id}`), 404, 'not-found')
    await r.no(r.post(u, 'schedules/files/remove', { id, file: f.id }), 404, 'not-found')
    await r.no(r.post('asha', 'schedules', { ...base, files: [await upload(u, 'theirs.txt', 'x')] }), 409, 'files-not-found')
  }
  const other = await make({ goal: 'Another one' })
  await r.no(r.post('asha', 'schedules/files/remove', { id: other, file: f.id }), 404, 'not-found')
  assert.equal((await r.t.q(`SELECT 1 AS x FROM "CoworkerSchedule"`)).length, 2, 'the refused ones were taken back')
  assert.equal((await names(id)).length, 1)
})

test('five files and 20 MB at most, never a program, not for a reminder, and all go with it when it ends', { skip }, async () => {
  const id = await make()
  for (let i = 0; i < SCHEDULE_FILES.many; i++) await r.ok(put('asha', id, `n${i}.txt`, `${i}`))
  await r.no(put('asha', id, 'one more.txt', 'x'), 422, 'too-many-files')
  await r.ok(put('asha', id, 'N1.TXT', 'again'))
  assert.equal((await names(id)).length, 5)
  await r.no(put('asha', id, 'run.exe', Buffer.from('MZ')), 422)
  await r.no(put('asha', id, 'empty.txt', ''), 422)
  const big = await make({ goal: 'Big ones' })
  await r.t.q(`INSERT INTO "CoworkerScheduleFile" ("id","organizationId","userId","scheduleId","name","type","size","sha256","bytes","at") VALUES ('b1','firm-a','asha',$1,'big.txt','txt',$2::int,'x','x',now())`, big, SCHEDULE_FILES.bytes - 3)
  await r.no(put('asha', big, 'x.txt', '1234'), 422, 'too-big')
  await r.ok(put('asha', big, 'x.txt', '123'))
  const watch = await make({ kind: 'deadlines', goal: '' })
  await r.no(put('asha', watch, 'x.txt', '1'), 404, 'not-found')
  await r.t.q(`DELETE FROM "CoworkerSchedule" WHERE "id" = $1`, id)
  assert.equal((await r.t.q(`SELECT 1 AS x FROM "CoworkerScheduleFile" WHERE "scheduleId" = $1`, id)).length, 0)
})

test('two uploads at once never pass the limit', { skip }, async () => {
  const id = await make()
  await Promise.all(Array.from({ length: 9 }, (_, i) => put('asha', id, `p${i}.txt`, 'x')))
  assert.equal((await names(id)).length, SCHEDULE_FILES.many)
})

test('old runs give their copies back after ten, the newest and open ones keep them', { skip }, async () => {
  const id = await make()
  await r.ok(put('asha', id, 'a.txt', 'words'))
  const all: string[] = []
  for (let i = 0; i < 13; i++) { const j = (await due(id))!; all.push(j); await r.t.q(`UPDATE "CoworkerJob" SET "createdAt" = $2::timestamptz, "seenAt" = $2::timestamptz WHERE "id" = $1`, j, new Date(now)); await status(j, 'done') }
  const kept = await Promise.all(all.map(async (j) => (await inJob(j))[0]!.bytes.length > 0))
  assert.deepEqual(kept, [...Array<boolean>(3).fill(false), ...Array<boolean>(10).fill(true)])
})

test('a coworker gives files of its own talk, with their names on the card; a wrong name stops before the card', { skip }, async () => {
  let args: Array<[string, unknown]> = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Prices'; const c = args[h.turn - 1]; return c ? [c] : 'Done.' }, { more: (at) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now: at }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db }).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
  const { jobId } = await w.job('Every day at 9 fill the list, with this price list')
  const k = await keep(r.t.db, { ...whoIs('asha'), jobId, actionId: randomUUID() }, 'coworker', 'prices.csv', Buffer.from('cement,400'))
  assert.ok(k.ok)
  const say = (files: unknown) => ({ goal: 'Fill the price list', rule: { every: 'day', time: '09:00' }, needsComputer: false, settings: null, files })
  args = [['schedules.create', say([{ file: 'f1', name: 'other.csv' }])], ['schedules.create', say([{ file: 'f1', name: 'prices.csv' }])]]
  await w.drain()
  const rows = await r.t.q<{ id: string; status: string; reason: string | null; summary: string }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "createdAt","requestKey"`, jobId)
  assert.match(rows[0]!.reason ?? '', /^no-such-file/)
  assert.equal(rows[1]!.status, 'waiting')
  assert.match(rows[1]!.summary, /With each run: prices\.csv/)
  assert.equal((await r.t.q(`SELECT 1 AS x FROM "CoworkerSchedule"`)).length, 0)
  await w.sayYes(); await w.drain()
  const [made] = await r.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerSchedule"`)
  assert.deepEqual((await names(made!.id)).map((f) => f.name), ['prices.csv'])
  assert.deepEqual((await inJob((await due(made!.id))!)).map((f) => f.bytes.toString()), ['cement,400'])
})

test('a turn left out because an old card waits rings once, says which run, and rings again only for another run', { skip }, async () => {
  const id = await make({ goal: 'रोज़ की सूची भरो' })
  const one = (await due(id))!
  await status(one, 'working')
  assert.equal(await due(id), null)
  assert.deepEqual(await bells(), [], 'a run that still works needs nobody')
  await status(one, 'waiting', 'approval')
  assert.equal(await due(id), null)
  assert.equal(await due(id), null)
  const [b, ...more] = await bells()
  assert.deepEqual([more.length, b!.userId, b!.title, b!.linkTo], [0, 'asha', 'A repeating job is waiting for you', `/dashboard/coworkers?job=${one}`])
  assert.match(b!.body, /रोज़ की सूची भरो.*still waits for your answer.*no new run starts/)
  await r.t.q(`UPDATE "Notification" SET "read" = true`)
  assert.equal(await due(id), null)
  assert.equal((await bells()).length, 1, 'they have read it: the next turn left out does not ring again')
  await status(one, 'done')
  const two = (await due(id))!
  await status(two, 'waiting', 'approval')
  now += DAY
  assert.equal(await due(id), null)
  assert.equal((await bells()).length, 2)
})
