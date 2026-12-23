// An event Forge put into the calendar is taken out again, but only while it is still just as Forge made it. And what
// Google said when it took an email, an invitation or a moved event. The real gate, approvals and tables; the calendar
// is a pretend one that keeps its events, the mailbox is Google's real library with a pretend Gmail behind it.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate } from '../../../lib/coworkers/gate'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import { eventNow, type RawEvent } from '../../../lib/coworkers/google-event'
import { issueTicket, type TicketSubject } from '../../../lib/coworkers/ticket'
import { NotDoneError, ToolRegistry } from '../../../lib/coworkers/tools'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { askUndo } from '../../../lib/coworkers/undo'
import { PretendGmail } from '../../coworkers-lab/mail/gmail'
import { fakeVerify, freshDatabase, keys, oddResult, skip, type TestDb } from './harness'

let t: TestDb
let gmail: PretendGmail
let gate: Gate
let approvals: Approvals
/** Tuesday 12 January 2027, 9:00 in India. */
const NOW = Date.parse('2027-01-12T03:30:00Z')
const asha = { orgId: 'firm-a', userId: 'asha' }
/** What stands in the calendar. The tests judge this. */
let book = new Map<string, RawEvent>()
let blind = false
const told: string[] = []

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  gmail = new PretendGmail()
  let n = 0
  const there = (id: string): RawEvent => { const e = book.get(id); if (!e) throw new NotDoneError('not-found'); return e }
  const door = {
    mail: await gmail.door(),
    contacts: { search: async () => ({ contacts: [] }) },
    calendar: {
      zone: async () => 'Asia/Kolkata', list: async () => [...book].map(([id, e]) => ({ id, title: e.summary, start: e.start?.dateTime, end: e.end?.dateTime })),
      get: async (_w: unknown, id: string) => { if (blind) throw new Error('google-is-not-answering'); return eventNow(there(id)) },
      // As Google does: spaces at the ends go.
      create: async (_w: unknown, a: { title: string; start: string; end: string; place: string; notes: string; guests: string[] }) => {
        const id = `ev${++n}`
        book.set(id, { summary: a.title.trim(), location: a.place.trim(), description: a.notes.trim(), status: 'confirmed', start: { dateTime: a.start }, end: { dateTime: a.end }, attendees: a.guests.map((email) => ({ email })) })
        return { id, title: a.title.trim(), start: a.start, end: a.end }
      },
      move: async (_w: unknown, a: { id: string; start: string; end: string }) => { const e = { ...there(a.id), start: { dateTime: a.start }, end: { dateTime: a.end } }; book.set(a.id, e); return { title: e.summary, start: a.start, end: a.end } },
      cancel: async (_w: unknown, id: string) => { const e = there(id); told.push(...eventNow(e).guests); book.delete(id); return { cancelled: true } },
    },
  } as unknown as GoogleDoor
  gate = new Gate({ oddResult, db: t.db, tools: new ToolRegistry(googleTools(door, t.db)), keys, now: () => NOW, stillHere: async () => true })
  approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now: () => NOW })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','Asha','asha@studio.example','x','EMPLOYEE',false,now())`)
})
after(async () => { if (skip) return; await gmail.stop(); await t.close() })
beforeEach(() => { if (skip) return; book = new Map([['old', { summary: 'Lunch', start: { dateTime: '2027-01-15T13:00:00+05:30' }, end: { dateTime: '2027-01-15T14:00:00+05:30' } }]]); blind = false; told.length = 0; gmail.mails = [] })

let n = 0
interface Row { id: string; status: string; reason: string | null; result: unknown; summary: string; proof: string | null; wayBack: { args: unknown } | null; hash: string; risk: string }
const row = async (id: string): Promise<Row> => (await t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!
async function yes(id: string): Promise<string> {
  const shown = [{ id, hash: (await row(id)).hash }]
  const step = await approvals.beginStepUp('firm-a', 'asha', shown)
  await approvals.approve('firm-a', 'asha', shown, { stepUpId: step.stepUpId, assertion: `signed:asha:${step.challenge}` })
  return (await gate.executeApproved('firm-a', id)).status
}
/** Asked for, said yes to, done. */
async function did(what: string, args: unknown): Promise<Row> {
  const s = { ...asha, projectId: null, coworkerId: 'w08', jobId: `cal-${++n}` } as unknown as TicketSubject
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","createdAt","updatedAt","deadlineAt") VALUES ($1,'firm-a','asha','w08','Do it with ravi@build.example','working',60,$2::timestamptz,$2::timestamptz,$3::timestamptz)`, s.jobId, new Date(NOW).toISOString(), new Date(NOW + 9 * 86_400_000).toISOString())
  const [tool, action] = what.split('.') as [string, string]
  const a = await gate.request({ ticket: issueTicket(s, 'gate', keys, NOW), tool, action, args, requestKey: `k${n}` })
  assert.equal(a.status, 'waiting', JSON.stringify(a))
  assert.equal(await yes(a.actionId!), 'done')
  return row(a.actionId!)
}
const EVENT = { title: 'Site visit ', start: '2027-01-15T11:00:00+05:30', end: '2027-01-15T12:00:00+05:30', place: 'Gate 2', notes: 'Bring boots\nand a hat ', video: false }
const undo = async (id: string): Promise<Row> => { const u = await askUndo(t.db, asha, id, new Date(NOW + 60_000)); assert.ok(u.ok, JSON.stringify(u)); return row(u.id) }

test('an event is taken out again: the calendar is just as it was, and nobody is told', { skip }, async () => {
  const was = structuredClone([...book])
  const a = await did('calendar.add', EVENT)
  assert.equal(book.size, 2)
  const u = await undo(a.id)
  assert.deepEqual([u.status, u.risk, u.summary, book.size], ['waiting', 'X', 'Take back "Add "Site visit " to your calendar": Cancel "Site visit"', 2], 'nothing before the yes')
  assert.equal(await yes(u.id), 'done')
  assert.deepEqual([[...book], told], [was, []])
})

test('somebody changed it in between: it stays, whatever it was that changed', { skip }, async () => {
  const changes: Array<[string, RawEvent]> = [
    ['the title', { summary: 'Site visit with Ravi' }], ['the time it begins', { start: { dateTime: '2027-01-15T11:30:00+05:30' } }], ['the time it ends', { end: { dateTime: '2027-01-15T12:30:00+05:30' } }], ['the place', { location: 'Gate 3' }], ['the notes', { description: 'My own notes' }],
    ['the guests', { attendees: [{ email: 'ravi@build.example' }] }], ['a file or a repeat', { recurrence: ['RRULE:FREQ=WEEKLY'] }], ['a file or a repeat', { attachments: [{}] }],
  ]
  for (const [what, change] of changes) {
    book.clear()
    const a = await did('calendar.add', EVENT)
    const u = await undo(a.id)
    const [id] = [...book.keys()]
    book.set(id!, { ...book.get(id!), ...change })
    assert.equal(await yes(u.id), 'failed', what)
    const r = await row(u.id)
    assert.deepEqual([r.reason, r.result], ['changed-since', { said: `Nothing was taken back, because it was changed since: not the same any more: ${what}.` }])
    assert.deepEqual([book.size, told], [1, []], what)
  }
})

test('it is gone already, or cancelled: nothing is done and the person reads why', { skip }, async () => {
  for (const how of ['gone', 'cancelled']) {
    book.clear()
    const u = await undo((await did('calendar.add', EVENT)).id)
    const [id] = [...book.keys()]
    if (how === 'gone') book.clear(); else book.set(id!, { ...book.get(id!), status: 'cancelled' })
    assert.equal(await yes(u.id), 'failed', how)
    assert.deepEqual((await row(u.id)).result, { said: 'Nothing was taken back, because it was changed since: it is not in the calendar any more.' }, how)
  }
})

test('Google does not answer when it is to be taken out: nothing happens, and it can be asked again', { skip }, async () => {
  const a = await did('calendar.add', EVENT)
  const u = await undo(a.id)
  blind = true
  assert.equal(await yes(u.id), 'failed')
  assert.ok(!/in the calendar|changed/.test(JSON.stringify((await row(u.id)).result ?? '')), 'nobody looked, so nothing is said about it')
  assert.equal(book.size, 2)
  blind = false
  assert.equal(await yes((await undo(a.id)).id), 'done')
  assert.equal(book.size, 1)
})

test('the same event in another way of writing the time is still the same', { skip }, async () => {
  const a = await did('calendar.add', EVENT)
  const [id] = [...book.keys()].filter((k) => k !== 'old')
  book.set(id!, { ...book.get(id!), start: { dateTime: '2027-01-15T05:30:00Z' }, end: { dateTime: '2027-01-15T06:30:00Z' } })
  assert.equal(await yes((await undo(a.id)).id), 'done')
  assert.equal(book.size, 1)
})

test('Google does not say how it keeps the event: it stands, and there is no way back', { skip }, async () => {
  blind = true
  const a = await did('calendar.add', EVENT)
  assert.deepEqual([a.status, a.wayBack, book.size], ['done', null, 2])
  assert.ok(a.reason !== 'looked-again' && (a.result as { id?: string }).id, 'it was made, and that is certain')
  assert.deepEqual(await askUndo(t.db, asha, a.id, new Date(NOW)), { ok: false, why: 'nothing-to-undo' })
})

test('what goes out shows what Google said, without an address or a word of it; it has no way back', { skip }, async () => {
  const sent = await did('mail.send', { to: ['ravi@build.example'], cc: [], subject: 'Slab', text: 'Hello', files: [], replyTo: null })
  assert.equal(sent.proof, `Gmail keeps it as ${gmail.mails.find((m) => m.labelIds.includes('SENT'))!.id}`)
  const invited = await did('calendar.invite', { ...EVENT, guests: ['ravi@build.example'] })
  const id = [...book.keys()].find((k) => k !== 'old')!
  assert.equal(invited.proof, `Google Calendar keeps it as ${id}`)
  const moved = await did('calendar.move', { event: { id, title: 'Site visit', start: EVENT.start }, start: '2027-01-16T10:00:00+05:30', end: '2027-01-16T11:00:00+05:30' })
  assert.equal(moved.proof, `Google Calendar has it as ${id}, now on Saturday 16 January 2027 at 10:00`)
  assert.deepEqual([sent.wayBack, invited.wayBack, moved.wayBack], [null, null, null])
  const draft = gmail.put('To: ravi@build.example\r\nSubject: Note\r\n\r\nHello', { labels: ['DRAFT'] })
  gmail.drafts.push({ id: 'd-1', mail: draft })
  const box = await did('mailbox.send', { draft: { id: 'd-1', version: draft.id }, to: ['ravi@build.example'], cc: [], bcc: [], subject: 'Note', text: 'Hello', files: [] })
  assert.match(box.proof ?? '', /^Gmail keeps it as \w+$/)
})
