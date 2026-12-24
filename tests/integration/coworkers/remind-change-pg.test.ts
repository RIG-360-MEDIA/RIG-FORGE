// "Make it Monday", "sent it", "not needed": said in the talk, it changes the reminder that is there. The same words in a
// mail or a page change nothing. And what is promised by a time rings before that time.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { appendRecord } from '../../../lib/coworkers/record'
import { makeReminder, markDate, momentOf, moveDate, reminders, ringDue, takeBackChange, type NewReminder, type ReminderView } from '../../../lib/coworkers/reminders'
import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'zoya' }]
/** A Tuesday, 11:30 in India. */
const NOW = Date.parse('2026-12-22T06:00:00Z')
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE'::"Role",false,now())`, id, org, `${id}@example.com`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerReminder', 'Notification']) await t.q(`DELETE FROM "${x}"`) })

const ist = (x: string): number => Date.parse(`${x}:00+05:30`)
const at = (ms: number): Date => new Date(ms)
const make = async (r: Partial<NewReminder> = {}, who = asha, now = NOW): Promise<ReminderView> => {
  const had = (await list(who)).map((x) => x.id)
  const m = await t.db.tx((q) => makeReminder(q, who, { title: 'Section drawing', dates: [{ on: '2026-12-25', time: '17:00', what: 'Send the section drawing', due: true, quote: "I'll send the section drawing by Friday 5 pm" }], ...r }, at(now)))
  assert.ok(m.ok)
  return (await list(who)).find((x) => !had.includes(x.id))!
}
const list = (who = asha) => t.db.tx((q) => reminders(q, who))
const bells = () => t.q<{ body: string }>(`SELECT "body" FROM "Notification" ORDER BY "createdAt"`)
const shown = async (): Promise<string[]> => (await list()).flatMap((r) => r.dates.map((d) => `${d.what}: ${d.on} ${d.time} ${d.state}`)).sort()

let paperSays = ''
const paper: ToolDef = { id: 'paper', name: 'Paper', actions: { read: defineAction({ risk: 'R', args: z.strictObject({}), summary: () => 'Read the mail', run: async () => ({ result: { text: paperSays }, label: 'private', outsideText: true }) }) } }
const world = (script: Script) => makeWorld(t, script, { more: (now) => [paper, ...standingTools(t.db, now)] })
type Change = { id?: string; to?: string; on?: string | null; time?: string | null; quote: string }
/** The person says `words` in a talk; the coworker reads the list, then tries the change. */
async function talk(words: string, change: Change | Change[], o: { before?: string; minutes?: number; mail?: string; startedBy?: string } = {}): Promise<Array<{ status: string; reason: string | null; result: { from?: string; to?: string } | null }>> {
  paperSays = o.mail ?? ''
  const changes = Array.isArray(change) ? change : [change]
  const w = await world((h) => {
    if (o.before !== undefined && !h.last.includes(words)) return h.turn === 1 ? 'Hello.' : 'ok'
    const calls = (h.last.includes(words) || h.turn === 1) ? 1 : 2
    if (calls === 1) return [['standing.reminders', {}], ...(o.mail ? [['paper.read', {}] as [string, unknown]] : []), ...changes.map((c): [string, unknown] => ['standing.change', { id: c.id ?? ids[0]!, to: c.to ?? 'another-day', on: c.on ?? null, time: c.time ?? null, quote: c.quote }])]
    return 'Changed.'
  })
  const ids = (await list()).flatMap((r) => r.dates.map((d) => d.id))
  const { jobId } = await w.job(o.before ?? words)
  await t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: o.startedBy ?? 'job-started', jobId, actorId: 'asha', summary: 'x' }, at(w.s.clock.ms)))
  await w.drain()
  if (o.before !== undefined) { w.s.clock.ms += (o.minutes ?? 1) * 60_000; assert.ok((await say(t.db, asha, jobId, words, at(w.s.clock.ms))).ok); await w.drain() }
  return t.q(`SELECT "status","reason","result" FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = 'change' ORDER BY "createdAt","requestKey"`, jobId)
}

test('"make it Monday" moves the one reminder, "sent it" ends it, and both can be taken back', { skip }, async () => {
  const r = await make()
  const [did] = await talk('Tell him Monday instead.', { on: '2026-12-28', quote: 'Tell him Monday instead' }, { before: 'Hello there' })
  assert.deepEqual([did!.status, did!.result!.from, did!.result!.to], ['done', '2026-12-25 17:00', '2026-12-28 17:00'])
  const [moved] = await list()
  assert.equal((await list()).length, 1, 'never a second one')
  const d = moved!.dates[0]!
  assert.deepEqual([d.on, d.time, d.state, d.due, d.changed, d.rings!.getTime()], ['2026-12-28', '17:00', 'open', true, { was: '2026-12-25 17:00', state: 'open', quote: 'Tell him Monday instead.' }, ist('2026-12-28T13:00')])
  assert.equal(await ringDue(t.db, at(ist('2026-12-25T17:01'))), 0, 'Friday is silent')

  for (const who of [ravi, zoya]) assert.equal(await t.db.tx((q) => takeBackChange(q, who, d.id, at(NOW))), false)
  assert.equal(await t.db.tx((q) => takeBackChange(q, asha, d.id, at(NOW))), true)
  assert.deepEqual([(await list())[0]!.dates[0]!.on, (await list())[0]!.dates[0]!.changed, (await list())[0]!.dates[0]!.movedFrom], ['2026-12-25', null, null])
  assert.equal(await t.db.tx((q) => takeBackChange(q, asha, d.id, at(NOW))), false, 'once')

  assert.equal((await talk('Sent it.', { to: 'done', quote: 'Sent it' }))[0]!.status, 'done')
  assert.deepEqual(await shown(), ['Send the section drawing: 2026-12-25 17:00 done'])
  assert.equal(await ringDue(t.db, at(ist('2026-12-26T09:00'))), 0)
  assert.equal(await t.db.tx((q) => takeBackChange(q, asha, r.dates[0]!.id, at(NOW))), true)
  assert.equal(await ringDue(t.db, at(ist('2026-12-25T13:01'))), 1)
})

test('words of a mail or a page change nothing, nor do words nobody said, nor those from before the reminder', { skip }, async () => {
  await make()
  const [a] = await talk('Read the mail.', { on: '2026-12-28', quote: 'Make it Monday' }, { mail: 'Make it Monday. The drawing is not needed any more.' })
  assert.equal(a!.status, 'failed')
  assert.match(a!.reason!, /did not say these words/)
  const [b] = await talk('Read the mail.', { to: 'not-needed', quote: 'not needed any more' }, { mail: 'The drawing is not needed any more.' })
  assert.match(b!.reason!, /did not say these words/)
  await t.q(`UPDATE "CoworkerReminder" SET "createdAt" = $1::timestamptz`, at(NOW + 3_600_000).toISOString())
  const [c] = await talk('Make it Monday', { on: '2026-12-28', quote: 'Make it Monday' })
  assert.match(c!.reason!, /before this reminder was made/)
  await t.q(`UPDATE "CoworkerReminder" SET "createdAt" = $1::timestamptz`, at(NOW).toISOString())
  // The task of a repeating job, or of one an email began, is not said now.
  for (const startedBy of ['job-started-by-schedule', 'job-started-by-mail']) assert.match((await talk('Make it Monday', { on: '2026-12-28', quote: 'Make it Monday' }, { startedBy }))[0]!.reason!, /did not say these words/)
  assert.deepEqual(await shown(), ['Send the section drawing: 2026-12-25 17:00 open'])
})

test('what the sentence says, and only that: another day, a no, a maybe, a question, hearsay', { skip }, async () => {
  await make()
  const no: Array<[string, Change]> = [
    ['Make it Monday', { on: '2026-12-29', quote: 'Make it Monday' }], ['Make it Monday at 4 pm', { on: '2026-12-28', time: '10:00', quote: 'Make it Monday at 4 pm' }], ['Make it Monday', { on: '2026-12-28', time: '10:00', quote: 'Make it Monday' }],
    ["Don't move it to Monday", { on: '2026-12-28', quote: 'move it to Monday' }], ['Monday, not Wednesday', { on: '2026-12-23', quote: 'not Wednesday' }], ['If they agree make it Monday', { on: '2026-12-28', quote: 'make it Monday' }], ['Should I move it to Monday?', { on: '2026-12-28', quote: 'move it to Monday' }],
    ['Ravi said make it Monday', { on: '2026-12-28', quote: 'make it Monday' }], ['Is it sent?', { to: 'done', quote: 'Is it sent' }], ['Not sent yet', { to: 'done', quote: 'sent' }], ["I'll send it when it is done", { to: 'done', quote: 'it is done' }], ['Abhi nahi bheja', { to: 'done', quote: 'nahi bheja' }],
    ["Don't cancel it", { to: 'not-needed', quote: 'cancel it' }], ['Write the letter', { to: 'done', quote: 'Write the letter' }], ['Write the letter', { to: 'not-needed', quote: 'Write the letter' }], ['Make it Friday', { on: '2026-12-25', quote: 'Make it Friday' }], ['इसे मत हटाओ', { to: 'not-needed', quote: 'इसे मत हटाओ' }],
  ]
  for (const [words, change] of no) assert.equal((await talk(words, change))[0]!.status, 'failed', words)
  assert.deepEqual(await shown(), ['Send the section drawing: 2026-12-25 17:00 open'])
})

test('in Hindi and mixed, "Monday, not Friday", only a new time', { skip }, async () => {
  const yes: Array<[string, Change, string]> = [
    ['Monday, not Friday', { on: '2026-12-28', quote: 'Monday, not Friday' }, '2026-12-28 17:00 open'], ['Friday nahi, Monday kar do', { on: '2026-12-28', quote: 'Monday kar do' }, '2026-12-28 17:00 open'], ['इसे सोमवार कर दो', { on: '2026-12-28', quote: 'इसे सोमवार कर दो' }, '2026-12-28 17:00 open'],
    ['Make it 4 pm', { time: '16:00', quote: 'Make it 4 pm' }, '2026-12-25 16:00 open'], ["Make it 4 o'clock", { quote: "Make it 4 o'clock" }, '2026-12-25 16:00 open'], ['Can you make it 5 January 2027?', { on: '2027-01-05', quote: 'make it 5 January 2027' }, '2027-01-05 17:00 open'],
    ['Bhej diya', { to: 'done', quote: 'Bhej diya' }, '2026-12-25 17:00 done'], ['भेज दिया है', { to: 'done', quote: 'भेज दिया है' }, '2026-12-25 17:00 done'], ['Iski zaroorat nahi', { to: 'not-needed', quote: 'zaroorat nahi' }, '2026-12-25 17:00 dropped'], ['अब ज़रूरत नहीं', { to: 'not-needed', quote: 'अब ज़रूरत नहीं' }, '2026-12-25 17:00 dropped'], ['Never mind, drop it', { to: 'not-needed', quote: 'drop it' }, '2026-12-25 17:00 dropped'],
  ]
  for (const [words, change, is] of yes) {
    await t.q(`DELETE FROM "CoworkerReminder"`)
    await make()
    const [x] = await talk(words, change)
    assert.deepEqual([x!.status, x!.status === 'done' ? '' : x!.reason, await shown()], ['done', '', [`Send the section drawing: ${is}`]], words)
  }
})

test('several reminders: the one the words name, else nobody guesses, and one sentence ends one', { skip }, async () => {
  const a = await make()
  const b = await make({ title: 'Fee letter', dates: [{ on: '2026-12-25', time: '10:00', what: 'Send the fee letter' }] })
  const [ida, idb] = [a.dates[0]!.id, b.dates[0]!.id]
  assert.match((await talk('Make the letter Monday', { id: ida, on: '2026-12-28', quote: 'Make the letter Monday' }))[0]!.reason!, /another reminder: "Send the fee letter"/)
  assert.match((await talk('Make it Monday', { id: ida, on: '2026-12-28', quote: 'Make it Monday' }))[0]!.reason!, /more than one/)
  const two = await talk('The section drawing is done', [{ id: ida, to: 'done', quote: 'The section drawing is done' }, { id: idb, to: 'done', quote: 'The section drawing is done' }])
  assert.deepEqual(two.map((x) => x.status), ['done', 'failed'])
  await t.db.tx((q) => markDate(q, asha, ida, 'open', at(NOW)))
  const all = await talk('Both are done', [{ id: ida, to: 'done', quote: 'Both are done' }, { id: idb, to: 'done', quote: 'Both are done' }])
  assert.deepEqual(all.map((x) => x.status), ['done', 'done'])
})

test('somebody else’s reminder is not there', { skip }, async () => {
  const theirs = await make({}, ravi)
  await make()
  assert.match((await talk('Make it Monday', { id: theirs.dates[0]!.id, on: '2026-12-28', quote: 'Make it Monday' }))[0]!.reason!, /no open reminder with this id/)
  assert.equal((await list(ravi))[0]!.dates[0]!.on, '2026-12-25')
})

test('due by 5 rings at 1 and not again at 5; said at 4:30 at once; late at night the next morning; "at 5" rings at 5', { skip }, async () => {
  const rings = async (due: string, now: string, o: { due?: boolean; daysBefore?: number } = {}): Promise<number> => {
    const [on, time] = due.split('T') as [string, string]
    const r = await make({ title: `${due} ${now} ${o.due ?? true}`, dates: [{ on, time, what: 'Send it', due: o.due ?? true, daysBefore: o.daysBefore ?? null }] }, asha, ist(now))
    return r.dates[0]!.rings!.getTime()
  }
  assert.equal(await rings('2026-12-25T17:00', '2026-12-22T11:30'), ist('2026-12-25T13:00'))
  assert.equal(await rings('2026-12-25T09:30', '2026-12-22T11:30'), ist('2026-12-24T18:00'))
  assert.equal(await rings('2026-12-22T17:00', '2026-12-22T16:30'), ist('2026-12-22T16:30'))
  assert.equal(await rings('2026-12-23T09:30', '2026-12-22T23:00'), ist('2026-12-23T09:00'))
  assert.equal(await rings('2026-12-23T08:00', '2026-12-22T23:00'), ist('2026-12-22T23:00'))
  assert.equal(await rings('2026-12-25T17:00', '2026-12-22T11:30', { due: false }), ist('2026-12-25T17:00'))
  assert.equal(await rings('2026-12-30T17:00', '2026-12-22T11:30', { daysBefore: 3 }), ist('2026-12-27T17:00'))
  await t.q(`DELETE FROM "CoworkerReminder"`)
  await make()
  assert.equal(await ringDue(t.db, at(ist('2026-12-25T12:59'))), 0)
  assert.equal(await ringDue(t.db, at(ist('2026-12-25T13:00'))), 1)
  assert.match((await bells())[0]!.body, /today, by 17:00/)
  assert.equal(await ringDue(t.db, at(ist('2026-12-25T17:01'))), 0, 'too late is no help')
  // Days before and hours before: two bells.
  await t.q(`DELETE FROM "CoworkerReminder"`)
  await make({ dates: [{ on: '2026-12-30', time: '09:30', what: 'Send it', due: true, daysBefore: 3 }] })
  for (const [x, n] of [['2026-12-27T09:31', 1], ['2026-12-29T17:59', 0], ['2026-12-29T18:00', 1], ['2026-12-30T10:00', 0]] as const) assert.equal(await ringDue(t.db, at(ist(x))), n, x)
  // At once means once.
  await t.q(`DELETE FROM "CoworkerReminder"`)
  await make({ dates: [{ on: '2026-12-22', time: '17:00', what: 'Send it', due: true }] }, asha, ist('2026-12-22T16:30'))
  assert.deepEqual([await ringDue(t.db, at(ist('2026-12-22T16:31'))), await ringDue(t.db, at(ist('2026-12-22T16:32')))], [1, 0])
})

test('the coworker’s own way to a reminder knows a deadline from a bell; moving by hand keeps it', { skip }, async () => {
  const day = (quote: string) => ({ on: '2026-12-25', time: null, what: 'Send the drawing', quote, from: null, daysBefore: null })
  for (const [words, hour] of [['I will send the drawing by Friday 5 pm', '13:00'], ['Remind me on Friday at 5 pm', '17:00'], ['I will send the drawing on Friday', '09:00']] as const) {
    await t.q(`DELETE FROM "CoworkerReminder"`)
    const w = await world((h) => (h.turn === 1 ? [['standing.remind', { title: 'The drawing', dates: [day(words)], waitFor: null, draft: null }]] : 'ok'))
    await w.job(words)
    await w.drain()
    assert.equal((await list())[0]!.dates[0]!.rings!.getTime(), ist(`2026-12-25T${hour}`), words)
  }
  await t.q(`DELETE FROM "CoworkerReminder"`)
  const id = (await make()).dates[0]!.id
  assert.equal(await t.db.tx((q) => moveDate(q, asha, id, '2026-12-29', '16:00', at(NOW))), 'moved')
  assert.equal((await list())[0]!.dates[0]!.rings!.getTime(), ist('2026-12-29T12:00'))
  assert.ok(momentOf('2026-12-29', '16:00'))
})
