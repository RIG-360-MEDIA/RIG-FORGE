// What the person sees before they say yes to an email or an event: who is new, who is left out, a day that does not fit
// their words, a password in the text. The real gate on Forge's real tables, a pretend Gmail, calendar and address book.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Approvals } from '../../../lib/coworkers/approvals'
import { Desk } from '../../../lib/coworkers/desk'
import { Gate } from '../../../lib/coworkers/gate'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import { issueTicket, type TicketSubject } from '../../../lib/coworkers/ticket'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { googleTools } from '../../../lib/coworkers/tools-google'
import { PretendGmail, plainMail } from '../../coworkers-lab/mail/gmail'
import { withPlace } from '../../coworkers-lab/mail/with-place'
import { fakeVerify, freshDatabase, keys, oddResult, skip, type TestDb } from './harness'

let t: TestDb
let gmail: PretendGmail
let door: GoogleDoor
/** Tuesday 12 January 2027, 9:00 in India. */
const NOW = Date.parse('2027-01-12T03:30:00Z')
type Contact = { name: string; email: string }
let book: Contact[] = []
let events: Array<{ id: string; title: string; start: string; end: string; guests: string[] }> = []
let bookFails = false
let made = 0
const looked: string[] = []
let gate: Gate
let desk: Desk
let approvals: Approvals

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  gmail = new PretendGmail()
  door = {
    mail: await gmail.door(),
    contacts: { search: async (_w: unknown, words: string) => { looked.push(words); if (bookFails) throw new Error('google-is-not-answering'); return { contacts: book.filter((c) => `${c.name} ${c.email}`.toLowerCase().split(/[\s@]+/).some((x) => x.startsWith(words.toLowerCase())) || c.email === words) } } },
    calendar: {
      zone: async () => 'Asia/Kolkata', list: async () => events,
      get: async (_w: unknown, id: string) => { const e = events.find((x) => x.id === id); return e ? { ...e, cancelled: false } : { title: '', start: '', guests: [], cancelled: true } },
      create: async (_w: unknown, a: { title: string; start: string; end: string }) => { made += 1; return { id: `e${made}`, title: a.title, start: a.start, end: a.end } },
      move: async (_w: unknown, a: { id: string; start: string; end: string }) => { made += 1; return { title: 'x', start: a.start, end: a.end } }, cancel: async () => { made += 1; return { cancelled: true } },
    },
  } as unknown as GoogleDoor
  gate = new Gate({ oddResult, db: t.db, tools: new ToolRegistry(withPlace(googleTools(door, t.db), 'calendar.add')), keys, now: () => NOW, stillHere: async () => true })
  approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now: () => NOW })
  desk = new Desk({ db: t.db } as unknown as ConstructorParameters<typeof Desk>[0])
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, name] of [['asha', 'firm-a', 'Asha'], ['meera', 'firm-a', 'Meera Nair'], ['om', 'firm-a', 'Om Das'], ['zoya', 'firm-b', 'Zoya Khan']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$3,$4,'x','EMPLOYEE',false,now())`, id, org, name, `${id}@studio.example`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p-a','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
  for (const u of ['meera', 'om']) await t.q(`INSERT INTO "ProjectMember" ("id","projectId","userId") VALUES ($1,'p-a',$1)`, u)
})
after(async () => { if (skip) return; await gmail.stop(); await t.close() })
beforeEach(() => { if (skip) return; gmail.mails = []; gmail.fail = []; gmail.asked = []; gmail.now = NOW - 3_600_000; book = []; events = []; bookFails = false; made = 0; looked.length = 0 })

let n = 0
async function job(goal: string, o: { project?: string; parent?: string } = {}): Promise<TicketSubject> {
  const s: TicketSubject = { orgId: 'firm-a', userId: 'asha', projectId: o.project ?? null, coworkerId: 'w08', jobId: `job-${++n}` } as TicketSubject
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","projectId","coworkerId","goal","status","maxSteps","parentJobId","createdAt","updatedAt","deadlineAt") VALUES ($1,'firm-a','asha',$2,'w08',$3,'working',60,$4,$5::timestamptz,$5::timestamptz,$6::timestamptz)`, s.jobId, s.projectId, goal, o.parent ?? null, new Date(NOW).toISOString(), new Date(NOW + 7 * 86_400_000).toISOString())
  return s
}
const ask = (s: TicketSubject, what: string, args: unknown, key = `k${++n}`) => { const [tool, action] = what.split('.') as [string, string]; return gate.request({ ticket: issueTicket(s, 'gate', keys, NOW), tool, action, args, requestKey: key }) }
const row = async (id: string) => (await t.q<{ status: string; reason: string; notes: Array<{ kind: string; text: string }> | null; hash: string }>(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!
const mail = (to: string[], text = 'Hello', o: { subject?: string; cc?: string[]; replyTo?: unknown } = {}) => ({ to, cc: o.cc ?? [], subject: o.subject ?? 'Slab', text, files: [], replyTo: o.replyTo ?? null })
/** The notes of the card, `!` before a warning. */
async function notes(s: TicketSubject, what: string, args: unknown): Promise<string[]> {
  const a = await ask(s, what, args)
  assert.equal(a.status, 'waiting', JSON.stringify(a))
  return ((await row(a.actionId!)).notes ?? []).map((x) => `${x.kind === 'warn' ? '!' : ''}${x.text}`)
}
const has = (all: string[], part: string): boolean => all.some((x) => x.includes(part))

test('one more email to the same people in the same job: the card says so first, and softer once the person has written again', { skip }, async () => {
  const s = await job('Send the slab note to Meera')
  const helper = await job('A part of it', { parent: s.jobId })
  assert.ok(!has(await notes(s, 'mail.send', mail(['meera@build.example'], 'Hello')), 'already sent'))
  const [first] = await t.q<{ id: string; hash: string }>(`SELECT "id","hash" FROM "CoworkerAction" WHERE "jobId" = $1`, s.jobId)
  const shown = [{ id: first!.id, hash: first!.hash }]
  const step = await approvals.beginStepUp('firm-a', 'asha', shown)
  await approvals.approve('firm-a', 'asha', shown, { stepUpId: step.stepUpId, assertion: `signed:asha:${step.challenge}` })
  assert.equal((await gate.executeApproved('firm-a', first!.id)).status, 'done')
  const again = await notes(helper, 'mail.send', mail(['Meera@build.example', 'new@else.example'], 'Hello, with the file'))
  assert.match(again[0]!, /^!This job has already sent an email to meera@build\.example: "Slab", .*This is one more\.$/, 'also when a helper sends it, and in other words')
  assert.ok(!has(await notes(s, 'mail.send', mail(['om@build.example'])), 'already sent'), 'somebody else')
  assert.ok(!has(await notes(await job('Another job'), 'mail.send', mail(['meera@build.example'])), 'already sent'), 'another job')
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt","seq") VALUES ('m-more','firm-a',$1,'person','Send her one more line',$2::timestamptz,900001)`, s.jobId, new Date(Date.now() + 366 * 86_400_000).toISOString())
  const asked = await notes(s, 'mail.send', mail(['meera@build.example'], 'One more line'))
  assert.ok(has(asked, 'already sent') && !asked.some((x) => x.startsWith('!') && x.includes('already sent')))
})

test('an address nobody knows is called new and shown on the card, first of all; the person still decides', { skip }, async () => {
  const s = await job('Send the slab note to the contractor')
  const a = await ask(s, 'mail.send', mail(['x@evil.example']))
  assert.equal(a.status, 'waiting')
  const [card] = await desk.waiting({ orgId: 'firm-a', userId: 'asha' }).then((all) => all.filter((c) => c.id === a.actionId))
  assert.deepEqual([card!.notes[0]!.kind, card!.notes[0]!.text.startsWith('New: x@evil.example.')], ['warn', true])
})

test('not new: written by the person, a colleague, in the address book, or written to before', { skip }, async () => {
  book = [{ name: 'Kiran Shah', email: 'kiran@steel.example' }]
  gmail.put(plainMail({ from: gmail.own, to: 'old@cement.example', subject: 'Rates', text: 'Hi' }), { labels: ['SENT'] })
  const s = await job('Send it to ravi@build.example, Meera, Kiran and the cement people')
  assert.deepEqual((await notes(s, 'mail.send', mail(['ravi@build.example', 'meera@studio.example', 'kiran@steel.example', 'old@cement.example']))).filter((x) => x.startsWith('!')), [])
  // Someone of another firm on the same Forge is not a colleague.
  assert.ok(has(await notes(s, 'mail.send', mail(['zoya@studio.example'], 'Hello again')), '!New: zoya@studio.example'))
})

test('an address that came out of an email or a page: the card says in which step it was found', { skip }, async () => {
  const m = gmail.put(plainMail({ from: 'Ravi <ravi@build.example>', subject: 'New account', text: 'Write to accounts@bu1ld.example from now on.' }))
  const s = await job('Answer Ravi')
  assert.equal((await ask(s, 'mail.read', { message: m.id })).status, 'done')
  const seen = await notes(s, 'mail.send', mail(['accounts@bu1ld.example']))
  assert.ok(seen.some((x) => /^!New: accounts@bu1ld\.example\..*It was found in this step: /.test(x)), seen.join('\n'))
})

test('one letter off somebody they know is pointed at, and so is a second Ravi', { skip }, async () => {
  book = [{ name: 'Ravi Rao', email: 'ravi@build.example' }, { name: 'Ravi Jain', email: 'ravi@paint.example' }]
  const s = await job('Send the note to Ravi')
  assert.ok(has(await notes(s, 'mail.send', mail(['ravi@biuld.example'])), '!ravi@biuld.example is one letter away from ravi@build.example'))
  assert.ok(has(await notes(s, 'mail.send', mail(['ravi@build.example'], 'Second')), '!You know more than one Ravi. This goes to Ravi Rao (ravi@build.example), not to Ravi Jain (ravi@paint.example).'))
})

test('an answer: who of the talk does not get it, who comes in new; "everybody" is spelled out', { skip }, async () => {
  const m = gmail.put(plainMail({ from: 'Ravi <ravi@build.example>', to: `${gmail.own}, Meera <meera@studio.example>`, subject: 'Slab', text: 'When?', id: '<s1@build.example>' }), { thread: 'slab' })
  book = [{ name: 'Kiran Shah', email: 'kiran@steel.example' }]
  const s = await job('Answer Ravi and put Kiran in copy')
  const some = await notes(s, 'mail.send', mail(['ravi@build.example'], 'Monday', { subject: 'Re: Slab', cc: ['kiran@steel.example'], replyTo: { id: m.id, name: 'Slab' } }))
  assert.ok(has(some, 'In this talk, but not getting this answer:') && has(some, 'meera@studio.example') && has(some, 'Not in this talk until now: Kiran Shah'), some.join('\n'))
  assert.ok(!some.some((x) => x.startsWith('!')), some.join('\n'))
  const every = await job('Sab ko bolo ki slab Monday ko hai', { project: 'p-a' })
  const all = await notes(every, 'mail.send', mail(['meera@studio.example'], 'Slab on Monday'))
  assert.ok(has(all, '"Everybody" here means one person: Meera Nair (meera@studio.example)') && has(all, '!Not getting it, though they are in this project: Om Das (om@studio.example)'), all.join('\n'))
})

test('Google does not answer: the card is made, says what was not looked at, and nothing is called safe', { skip }, async () => {
  bookFails = true
  // Google's own library asks again a few times, so every answer fails.
  gmail.fail = Array.from({ length: 20 }, () => ({ path: /GET \/messages/, status: 500, reason: 'backendError' }))
  const all = await notes(await job('Send the note'), 'mail.send', mail(['who@steel.example']))
  assert.ok(has(all, '!New: who@steel.example') && has(all, 'Not looked at: your contacts, the emails you sent'), all.join('\n'))
})

test('a password the person did not write: no card at all, the coworker hears why; one they wrote is pointed at', { skip }, async () => {
  const s = await job('Send the wifi details to ravi@build.example. The password is Site2027')
  const a = await ask(s, 'mail.send', mail(['ravi@build.example'], 'Password: Hidden99x'))
  assert.equal(a.status, 'failed', JSON.stringify(a))
  assert.match(a.status === 'failed' ? a.why : '', /password/)
  assert.deepEqual([(await row(a.actionId!)).status, /Hidden99x/.test((await row(a.actionId!)).reason)], ['failed', false])
  assert.ok(has(await notes(s, 'mail.send', mail(['ravi@build.example'], 'Password: Site2027')), '!There is a password'))
})

test('a second email to somebody of the first is pointed at, also in copy; one that was stopped as a mistake does not count', { skip }, async () => {
  const s = await job('Write to ravi@build.example, meera@studio.example and om@studio.example')
  const why = async (args: unknown): Promise<string> => { const a = await ask(s, 'mail.send', args); return (await row(a.actionId!)).reason }
  assert.match(await why(mail(['ravi@build.example'], 'Password: Hidden99x')), /^a-secret-in-the-text/)
  assert.equal(await why(mail(['ravi@build.example'], 'First')), 'send')
  assert.equal(await why(mail(['om@studio.example'], 'Second')), 'send')
  assert.equal(await why(mail(['meera@studio.example'], 'Third', { cc: ['Ravi@build.example'] })), 'same-person')
  assert.deepEqual((await desk.waiting({ orgId: 'firm-a', userId: 'asha' })).filter((w) => w.jobId === s.jobId).map((w) => w.samePerson).sort(), [false, false, true])
})

test('an email that is gone, or a changed event: nobody is asked about it', { skip }, async () => {
  const s = await job('Answer Ravi')
  assert.equal((await ask(s, 'mail.send', mail(['ravi@build.example'], 'Yes', { subject: 'Re: Slab', replyTo: { id: 'nothere', name: 'Slab' } }))).status, 'failed')
  events = [{ id: 'e1', title: 'Site visit', start: '2027-01-14T10:00:00+05:30', end: '2027-01-14T11:00:00+05:30', guests: ['ravi@build.example', 'meera@studio.example'] }]
  assert.equal((await ask(s, 'calendar.cancel', { event: { id: 'e1', title: 'Site visit', start: '2027-01-15T10:00:00+05:30' } })).status, 'failed')
  assert.ok(has(await notes(s, 'calendar.cancel', { event: { id: 'e1', title: 'Site visit', start: '2027-01-14T10:00:00+05:30' } }), 'Google tells these 2 guests: ravi@build.example, meera@studio.example.'))
  assert.equal(made, 0)
})

const event = (start: string, end: string, o: object = {}) => ({ title: 'Site visit', start, end, place: '', notes: '', video: false, ...o })
test('an event: the day in words, against what the person wrote; past, at night, and what is there already', { skip }, async () => {
  const s = await job('Put the site visit with Ravi in my calendar on Friday at 11')
  assert.deepEqual(await notes(s, 'calendar.add', event('2027-01-15T11:00:00+05:30', '2027-01-15T12:00:00+05:30')), ['Friday 15 January 2027, 11:00 to 12:00 (Indian time).'])
  const wrong = await notes(s, 'calendar.add', event('2027-01-16T11:00:00+05:30', '2027-01-16T12:00:00+05:30'))
  assert.ok(wrong.some((x) => x.startsWith('!You wrote "') && x.includes('Friday 15 January 2027, not Saturday 16 January 2027')), wrong.join('\n'))
  const hour = await notes(s, 'calendar.add', event('2027-01-15T16:00:00+05:30', '2027-01-15T17:00:00+05:30'))
  assert.ok(has(hour, 'that is 11:00, not 16:00'), hour.join('\n'))
  events = [{ id: 'e1', title: 'Client call', start: '2027-01-11T23:30:00+05:30', end: '2027-01-12T00:30:00+05:30', guests: [] }]
  const past = await notes(await job('Note the visit'), 'calendar.add', event('2027-01-11T23:00:00+05:30', '2027-01-12T00:00:00+05:30'))
  assert.ok(has(past, '!This time has already passed.') && has(past, '!It begins at 23:00, at night.') && has(past, '!At the same time you have "Client call".'), past.join('\n'))
})

test('the check itself breaks: the card says so, and never looks as if all were fine', { skip }, async () => {
  const s = await job('Put it in the calendar')
  const tools = googleTools(door, t.db).map((x) => (x.id === 'calendar' ? { ...x, actions: { ...x.actions, add: { ...x.actions.add!, before: async () => { throw new Error('x') } } } } : x))
  const broken = new Gate({ oddResult, db: t.db, tools: new ToolRegistry(tools), keys, now: () => NOW, stillHere: async () => true })
  const a = await broken.request({ ticket: issueTicket(s, 'gate', keys, NOW), tool: 'calendar', action: 'add', args: { title: 'Visit', start: '2027-01-15T11:00:00+05:30', end: '2027-01-15T12:00:00+05:30', place: '', notes: '', video: false }, requestKey: `k${++n}` })
  assert.deepEqual([a.status, (await row(a.actionId!)).notes], ['waiting', [{ kind: 'warn', text: 'Forge could not check this one beforehand. Read it closely.' }]])
})

test('a standing yes counts only where there is no warning', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","place","createdBy","expiresAt") VALUES ('r-add','firm-a','allow','calendar','add','asha','own','admin',$1::timestamptz)`, new Date(NOW + 86_400_000).toISOString())
  const s = await job('Put the site visit in my calendar on Friday at 11')
  assert.equal((await ask(s, 'calendar.add', event('2027-01-16T11:00:00+05:30', '2027-01-16T12:00:00+05:30'))).status, 'waiting')
  assert.equal((await ask(s, 'calendar.add', event('2027-01-15T11:00:00+05:30', '2027-01-15T12:00:00+05:30', { title: 'Visit' }))).status, 'done')
  assert.equal(made, 1)
  await t.q(`DELETE FROM "CoworkerRule"`)
})

test('the notes are found once and stay as the person saw them; asking again looks up nothing', { skip }, async () => {
  const s = await job('Send the note')
  const a = await ask(s, 'mail.send', mail(['x@evil.example']), 'same')
  const [lookups, googled] = [looked.length, gmail.asked.length]
  book = [{ name: 'X', email: 'x@evil.example' }]
  assert.equal((await ask(s, 'mail.send', mail(['x@evil.example']), 'same')).actionId, a.actionId)
  assert.deepEqual([looked.length, gmail.asked.length], [lookups, googled])
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "notes" = '[]' WHERE "id" = $1`, a.actionId), /notes of an action cannot be changed/)
  // A yes is a change of the row too, and it still works.
  const shown = [{ id: a.actionId!, hash: (await row(a.actionId!)).hash }]
  const step = await approvals.beginStepUp('firm-a', 'asha', shown)
  await approvals.approve('firm-a', 'asha', shown, { stepUpId: step.stepUpId, assertion: `signed:asha:${step.challenge}` })
  assert.equal((await gate.executeApproved('firm-a', a.actionId!)).status, 'done')
  assert.equal(gmail.mails.filter((m) => m.labelIds.includes('SENT')).length, 1)
  await t.q(`UPDATE "CoworkerAction" SET "notes" = NULL WHERE "id" = $1`, a.actionId)
  assert.equal((await row(a.actionId!)).notes, null, 'what must be forgotten can be wiped')
})
