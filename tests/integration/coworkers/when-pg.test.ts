// The tool that turns "tomorrow" into a date: it counts from the moment the words were written, in the person's own zone,
// and says so when it is not sure.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { GoogleDoor } from '../../../lib/coworkers/google'
import { ownWords } from '../../../lib/coworkers/own-words'
import type { ToolContext } from '../../../lib/coworkers/tools'
import { calendarWhen } from '../../../lib/coworkers/tools-when'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
/** Wednesday 13 January 2027, 23:50 in India; the job goes on 20 minutes later, on Thursday. */
const WROTE = Date.parse('2027-01-13T18:20:00Z')
const NOW = WROTE + 20 * 60_000
let zone: () => Promise<string>
const door = { calendar: { zone: () => zone() } } as unknown as GoogleDoor

const job = (id: string, org: string, user: string, goal: string, parent: string | null = null): Promise<unknown> => t.q(
  `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","deadlineAt","parentJobId","createdAt","updatedAt") VALUES ($1,$2,$3,'w08',$4,'working',9,now(),$5,$6::timestamptz,now())`,
  id, org, user, goal, parent, new Date(WROTE).toISOString())
const message = (id: string, jobId: string, role: string, text: string, at: number, org = 'firm-a'): Promise<unknown> =>
  t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz)`, id, org, jobId, role, text, new Date(at).toISOString())

before(async () => {
  if (skip) return
  t = await freshDatabase()
  await job('j-1', 'firm-a', 'asha', 'Kal shaam 5 baje Ravi se milna hai, invite him')
  await job('h-1', 'firm-a', 'asha', 'Set up the meeting for tomorrow', 'j-1')
  await job('j-2', 'firm-b', 'zoya', 'Meet on Sunday')
})
after(async () => { if (!skip) await t.close() })
beforeEach(() => { zone = async () => 'Asia/Kolkata' })

interface Got { day: string | null; start: string | null; end: string | null; sure: boolean; mayMean: string | null; notes: string[] }
async function when(words: string, o: { minutes?: number; written?: string; now?: number; ctx?: Partial<ToolContext> } = {}): Promise<Got> {
  const d = calendarWhen(door, t.db, () => o.now ?? NOW)
  const r = await d.run(d.args.parse({ words, minutes: o.minutes ?? null, written: o.written ?? null }) as never, { orgId: 'firm-a', userId: 'asha', projectId: null, coworkerId: 'w08', jobId: 'j-1', actionId: 'a', idempotencyKey: 'k', signal: new AbortController().signal, ...o.ctx } as ToolContext)
  assert.ok(d.returns!.safeParse(r.result).success, 'it gives what it says')
  return r.result as Got
}

test('"kal" written before midnight and read after it is still the day the person meant', { skip }, async () => {
  assert.deepEqual(await when('kal shaam 5 baje', { minutes: 45 }), { day: 'Thursday 14 January 2027, 17:00', start: '2027-01-14T17:00:00+05:30', end: '2027-01-14T17:45:00+05:30', sure: true, mayMean: null, notes: [] })
  // The helper asks with the same words: they stand in the job the person started.
  assert.equal((await when('Kal  shaam 5 baje', { ctx: { jobId: 'h-1' } })).day, 'Thursday 14 January 2027, 17:00')
  // Put another way by the coworker: the person's last message counts.
  assert.equal((await when('tomorrow 5 pm')).day, 'Thursday 14 January 2027, 17:00')
})

test('each message counts from its own time; what others wrote is not the person’s', { skip }, async () => {
  await message('m-1', 'j-1', 'person', 'Better tomorrow at 11', WROTE + 30 * 3_600_000)
  await message('m-2', 'j-1', 'coworker', 'Shall I take the day after tomorrow?', WROTE + 90 * 3_600_000)
  const now = WROTE + 100 * 3_600_000
  assert.equal((await when('tomorrow at 11', { now: WROTE + 31 * 3_600_000 })).start, '2027-01-16T11:00:00+05:30')
  const late = await when('kal shaam 5 baje', { now })
  assert.deepEqual([late.start, late.sure, late.notes], ['2027-01-14T17:00:00+05:30', false, ['that has already passed']])
  assert.deepEqual((await ownWords(t.db, { orgId: 'firm-a', jobId: 'h-1' })).map((w) => w.text), ['Kal shaam 5 baje Ravi se milna hai, invite him', 'Better tomorrow at 11'])
  assert.deepEqual(await ownWords(t.db, { orgId: 'firm-a', jobId: 'j-2' }), [], 'nothing of another firm')
  await t.q(`DELETE FROM "CoworkerMessage"`)
})

test('words from an email count from the date of that email', { skip }, async () => {
  assert.equal((await when('tomorrow at 11', { written: '2027-01-15T09:00:00+05:30' })).start, '2027-01-16T11:00:00+05:30')
})

test('not sure, no time, no day: all three are said and nothing is guessed', { skip }, async () => {
  const next = await when('next Friday')
  assert.deepEqual(next, { day: 'Friday 22 January 2027', start: null, end: null, sure: false, mayMean: 'Friday 15 January 2027', notes: ['"next" is understood in two ways', 'No time was named.'] })
  const none = await when('some time next week', { minutes: 30 })
  assert.deepEqual(none, { day: null, start: null, end: null, sure: false, mayMean: null, notes: ['These words name a week or a month, but no day.'] })
})

test('the zone of the person’s calendar counts; when it cannot be read, India', { skip }, async () => {
  zone = async () => 'Europe/London'
  const far = await when('tomorrow at 11', { minutes: 30 })
  assert.deepEqual([far.start, far.end, far.notes], ['2027-01-14T11:00:00+00:00', '2027-01-14T11:30:00+00:00', ['In the time zone Europe/London.']])
  zone = async () => { throw new Error('gone') }
  assert.equal((await when('tomorrow at 11')).start, '2027-01-14T11:00:00+05:30')
})
