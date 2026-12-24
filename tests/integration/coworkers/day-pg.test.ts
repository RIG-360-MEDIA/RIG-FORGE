// The morning brief on Forge's real tables: every part by itself, what failed is said, counts come from code, and nobody
// sees the tasks or the waiting jobs of somebody else.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { GoogleDoor } from '../../../lib/coworkers/google'
import type { DoorAnswer } from '../../../lib/coworkers/model-door'
import { dayTools, type DayConfig } from '../../../lib/coworkers/tools-day'
import { NotDoneError, type ToolContext } from '../../../lib/coworkers/tools'
import { PretendGmail, plainMail } from '../../coworkers-lab/mail/gmail'
import { said } from '../../coworkers-lab/mail/stand-in'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let gmail: PretendGmail
/** Friday 15 January 2027, 9:00 in India. */
const NOW = Date.parse('2027-01-15T03:30:00Z')
type Event = { title: string; start: string; end: string; location?: string | null; attendees?: Array<{ email: string; status: string }> }
let events: Event[] = []
let calendar: () => Promise<unknown> = async () => events
let zone: () => Promise<string> = async () => 'Asia/Kolkata'
let door: GoogleDoor
const asked: Array<{ from: string; to: string }> = []

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  gmail = new PretendGmail()
  door = { mail: await gmail.door(), calendar: { zone: () => zone(), list: async (_w: unknown, a: { from: string; to: string }) => { asked.push({ from: a.from, to: a.to }); return calendar() } } } as unknown as GoogleDoor
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@forge.test`)
  for (const [id, org, name, lead] of [['p-a', 'firm-a', 'Lake House', 'asha'], ['p-r', 'firm-a', 'Tower', 'ravi'], ['p-b', 'firm-b', 'Villa', 'zoya']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,$3,'ACTIVE','MEDIUM',$4,now())`, id, org, name, lead)
  const task = (id: string, org: string, project: string, title: string, who: string, due: string | null, more: { checker?: string; status?: string; active?: boolean } = {}) =>
    t.q(`INSERT INTO "Task" ("id","organizationId","title","status","priority","assigneeId","checkerId","projectId","dueDate","isActive","updatedAt") VALUES ($1,$2,$3,$4::"TaskStatus",'HIGH',$5,$6,$7,$8::timestamptz,$9::boolean,now())`, id, org, title, more.status ?? 'TODO', who, more.checker ?? null, project, due, more.active ?? true)
  await task('1', 'firm-a', 'p-r', 'Late one', 'asha', '2027-01-13')
  await task('2', 'firm-a', 'p-r', 'Today one', 'asha', '2027-01-15')
  await task('3', 'firm-a', 'p-r', 'Check this', 'ravi', '2027-01-16', { checker: 'asha' })
  await task('4', 'firm-a', 'p-r', 'Far away', 'asha', '2027-01-25')
  await task('5', 'firm-a', 'p-r', 'Finished', 'asha', '2027-01-15', { status: 'DONE' })
  await task('6', 'firm-a', 'p-r', 'Thrown away', 'asha', '2027-01-15', { active: false })
  await task('7', 'firm-a', 'p-r', 'Not hers', 'ravi', '2027-01-15')
  await task('8', 'firm-a', 'p-a', 'Late in her project', 'ravi', '2027-01-10')
  await task('9', 'firm-b', 'p-b', 'Other firm', 'asha', '2027-01-15')
  await task('10', 'firm-a', 'p-r', 'No date', 'asha', null)
})
after(async () => { if (skip) return; await gmail.stop(); await t.close() })
beforeEach(() => { if (skip) return; gmail.mails = []; gmail.fail = []; gmail.now = NOW - 3_600_000; events = []; calendar = async () => events; zone = async () => 'Asia/Kolkata'; asked.length = 0 })

interface Brief { day: string; notChecked: string[]; notes: string[]; needsYou: Array<{ subject: string; why: string }>; calendar: Array<Record<string, string>>; tasks: Array<Record<string, string>>; waitingForYes: Array<Record<string, string>>; canWait: Array<{ subject: string }> }
const ctx = { orgId: 'firm-a', userId: 'asha', projectId: null, coworkerId: 'w08', jobId: 'brief', actionId: 'a-1', idempotencyKey: 'k', signal: new AbortController().signal } as ToolContext
async function brief(over: Partial<DayConfig> = {}, who: Partial<ToolContext> = {}): Promise<Brief> {
  const [tool] = dayTools({ google: door, db: t.db, ask: async (_c, _k, a): Promise<DoorAnswer> => said(a.messages[1]!.text.includes('News') ? '{"sort":"can-wait","why":"only news"}' : '{"sort":"needs-you","why":"a question"}'), now: () => NOW, waitMs: 1500, mailMs: 4000, ...over })
  const d = tool!.actions.brief!
  const o = await d.run(d.args.parse({ hours: 24 }) as never, { ...ctx, ...who })
  assert.ok(d.returns!.safeParse(o.result).success, 'it gives what it says')
  assert.deepEqual([o.label, o.outsideText], ['private', true])
  return o.result as Brief
}
const mail = (subject: string): void => { gmail.put(plainMail({ from: 'Ravi <ravi@build.example>', subject, text: `${subject}?` })) }

test('a full morning: each part in its place, days and times in words, own tasks only', { skip }, async () => {
  mail('Slab'); mail('News of the week')
  events = [
    { title: 'Site visit', start: '2027-01-15T10:00:00+05:30', end: '2027-01-15T11:00:00+05:30', location: 'Lake House', attendees: [{ email: gmail.own, status: 'needsAction' }] },
    { title: 'Client call', start: '2027-01-15T05:00:00Z', end: '2027-01-15T05:30:00Z', attendees: [{ email: 'ravi@build.example', status: 'needsAction' }] },
    { title: 'Already over', start: '2027-01-15T08:00:00+05:30', end: '2027-01-15T08:30:00+05:30' },
    { title: 'Holiday', start: '2027-01-16', end: '2027-01-17' },
  ]
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","deadlineAt","createdAt","updatedAt") VALUES ('j-1','firm-a','asha','w05','Write the offer','waiting',9,now()+interval '1 day',now(),now()),('j-2','firm-a','ravi','w05','Of Ravi','waiting',9,now()+interval '1 day',now(),now())`)
  for (const j of ['j-1', 'j-2']) await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","risk","summary","status","createdAt","expiresAt") VALUES ('w-' || $1::text,'firm-a',$1,'k','mail','send','{}'::jsonb,repeat('a',64),'S','Send','waiting',now(),now()+interval '1 day')`, j)
  const r = await brief()
  assert.equal(r.day, 'Friday 15 January 2027')
  assert.deepEqual(r.notChecked, [])
  assert.deepEqual([r.needsYou.map((m) => [m.subject, m.why]), r.canWait.map((m) => m.subject)], [[['Slab', 'a question']], ['News of the week']])
  assert.deepEqual(r.calendar, [{ day: 'today', time: '10:00 to 11:00', title: 'Site visit', place: 'Lake House', open: 'You have not answered this invitation.' }, { day: 'today', time: '10:30 to 11:00', title: 'Client call' }, { day: 'tomorrow', time: 'all day', title: 'Holiday' }])
  assert.deepEqual(r.tasks.map((x) => [x.title, x.due, x.yours]), [['Late one', 'Wednesday 13 January 2027, 2 days late', undefined], ['Today one', 'Friday 15 January 2027, today', undefined], ['Check this', 'Saturday 16 January 2027, tomorrow', 'You check this one.']])
  assert.deepEqual(r.waitingForYes, [{ what: 'Send an email', job: 'Write the offer', coworker: 'Documents' }])
  assert.deepEqual(r.notes, ['Two at the same time today: "Site visit" (10:00 to 11:00) and "Client call" (10:30 to 11:00).', '1 task of others in projects you lead is late.'])
  assert.deepEqual(asked, [{ from: '2027-01-14T18:30:00.000Z', to: '2027-01-16T18:30:00.000Z' }], 'today and tomorrow, in India')
  assert.deepEqual((await brief({}, { jobId: 'j-1' })).waitingForYes, [], 'not the job that asks')
})

test('an email names a time that is taken: one line with both quotes; booked already, or no time: none', { skip }, async () => {
  const put = (subject: string, text: string): void => { gmail.put(plainMail({ from: 'Ravi <ravi@build.example>', subject, text })) }
  const clash = async (): Promise<string[]> => (await brief()).notes.filter((n) => / writes "|held against/.test(n))
  put('Slab', 'Can we meet on Tuesday at 11?')
  events = [{ title: 'Site visit', start: '2027-01-19T10:30:00+05:30', end: '2027-01-19T12:00:00+05:30' }]
  assert.deepEqual(await clash(), ['Ravi writes "Can we meet on Tuesday at 11?", but you have "Site visit" then: Tuesday 19 January 2027, 10:30 to 12:00.'])
  assert.deepEqual(asked.at(-1), { from: '2027-01-18T18:30:00.000Z', to: '2027-01-19T18:30:00.000Z' }, 'only that day is read')
  events = [{ title: 'Meeting', start: '2027-01-19T11:00:00+05:30', end: '2027-01-19T12:00:00+05:30', attendees: [{ email: 'ravi@build.example', status: 'accepted' }] }]
  assert.deepEqual(await clash(), [])
  events = [{ title: 'Site visit', start: '2027-01-19T10:30:00+05:30', end: '2027-01-19T12:00:00+05:30', attendees: [{ email: gmail.own, status: 'declined' }] }]
  assert.deepEqual(await clash(), [], 'the person said no to that one')
  calendar = async () => { throw new Error('broken') }
  assert.deepEqual(await clash(), ['Some emails name a day and a time. They could not be held against your calendar just now.'])
  gmail.mails = []; put('News of the week', 'Can we meet on Tuesday at 11?'); calendar = async () => events
  asked.length = 0
  assert.deepEqual([await clash(), asked.length], [[], 1], 'an email that can wait is not held against it')
})

test('the calendar fails, or never answers: the brief still comes, and says so', { skip, timeout: 30_000 }, async () => {
  mail('Slab')
  for (const [bad, line] of [[async () => { throw new Error('secret words from outside') }, /^Calendar: could not be read just now\.$/], [() => new Promise(() => {}), /^Calendar: could not be read just now\.$/], [async () => { throw new NotDoneError('google-calendar-not-connected') }, /^Calendar: not connected, so it was not looked at\.$/]] as const) {
    calendar = bad
    zone = bad as () => Promise<string>
    const r = await brief()
    assert.equal(r.notChecked.length, 1)
    assert.match(r.notChecked[0]!, line)
    assert.deepEqual([r.day, r.needsYou.length, r.tasks.length, r.calendar], ['Friday 15 January 2027', 1, 3, []])
  }
})

test('emails fail or the database does: the other parts are there, and every missing part is named', { skip }, async () => {
  gmail.fail = Array.from({ length: 12 }, () => ({ path: /GET \/messages/, status: 403, reason: 'insufficientPermissions' }))
  const r = await brief()
  assert.deepEqual([r.notChecked, r.tasks.length], [['New emails: Google does not allow Forge to read it. Connect Google again.'], 3])
  const broken = { tx: async () => { throw new Error('gone') } } as unknown as DayConfig['db']
  gmail.fail = []
  assert.deepEqual((await brief({ db: broken })).notChecked.map((x) => x.split(':')[0]), ['New emails', 'Tasks', 'Jobs waiting for you'])
})

test('a mailbox that hangs is given up in time, and one more part from elsewhere is a part like the others', { skip, timeout: 30_000 }, async () => {
  const slow = { ...door, mail: { ...door.mail, fresh: () => new Promise(() => {}) } } as unknown as GoogleDoor
  const r = await brief({ google: slow, mailMs: 300, more: [{ name: 'Held emails', read: async () => ({ fields: { held: [{ from: 'x' }] }, notes: ['One is held.'] }) }, { name: 'Broken one', read: () => { throw new Error('at once') } }] })
  assert.deepEqual([r.notChecked, (r as unknown as { held: unknown[] }).held.length, r.notes.includes('One is held.')], [['New emails: could not be read just now.', 'Broken one: could not be read just now.'], 1, true])
})

test('120 new emails: both numbers are said; and an empty morning says that it is empty', { skip }, async () => {
  for (let i = 0; i < 120; i++) mail(`News ${i}`)
  const r = await brief()
  assert.ok(r.notes.includes('There are 120 new emails. Only the newest 50 were looked at.'), r.notes.join('|'))
  assert.ok(r.notes.includes('50 emails can wait. 20 of them are listed.'))
  assert.equal(r.canWait.length, 20)
  gmail.mails = []
  const none = await brief({}, { userId: 'zoya', orgId: 'firm-b' })
  assert.deepEqual([none.tasks, none.waitingForYes, none.notes], [[], [], ['No new emails in the last 24 hours.', 'Nothing more in the calendar today and tomorrow.', 'No task of yours is due in the next 3 days.']])
})

test('the day is that of the person’s own zone', { skip }, async () => {
  zone = async () => 'America/New_York'
  const r = await brief()
  assert.equal(r.day, 'Thursday 14 January 2027')
  assert.deepEqual(asked, [{ from: '2027-01-14T05:00:00.000Z', to: '2027-01-16T05:00:00.000Z' }])
})
