// A repeating job looks for the sign-ins and switches it needs when it is made and each time it is shown. Through the
// page's own routes, and once through a coworker, the gate and the card.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { needsOf } from '../../../lib/coworkers/needs'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { skip } from './harness'
import { routeWorld, type Routes } from './route-world'
import { makeWorld } from './world'

let r: Routes
before(async () => { if (!skip) { r = await routeWorld() } })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerAction', 'CoworkerSchedule', 'CoworkerJob', 'CoworkerSwitch', 'CoworkerRight', 'CoworkerPlugin', 'CoworkerComputer', 'GoogleIntegration']) await r.t.q(`DELETE FROM "${x}"`) })

type Missing = ScheduleView['missing']
const base = { kind: 'job', goal: 'Read my new emails and list the open ones', coworkerId: 'w01', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }
const make = (over: object = {}): Promise<{ id: string; missing: Missing }> => r.ok(r.post('asha', 'schedules', { ...base, ...over }))
const shown = async (): Promise<Array<[string, string, string | null]>> => (await r.ok<{ schedules: ScheduleView[] }>(r.get('asha', 'schedules'))).schedules.flatMap((s) => s.missing.map((m): [string, string, string | null] => [m.need, m.why, m.connect]))
const google = (scopes: string, u = 'asha', org = 'firm-a'): Promise<unknown> => r.t.q(`INSERT INTO "GoogleIntegration" ("id","userId","organizationId","email","accessToken","refreshToken","expiresAt","scopes") VALUES ('g-' || $1::text,$1,$2,'x','x','x',now(),$3) ON CONFLICT ("userId") DO UPDATE SET "scopes" = $3`, u, org, scopes)
const MAIL = 'https://www.googleapis.com/auth/gmail.metadata'

test('what a task needs is read from its words, also in Hindi, and nothing else is', () => {
  const of = (goal: string, over: object = {}): string => needsOf({ kind: 'job', goal, needsComputer: false, ...over }).join()
  for (const [goal, needs] of [
    ['Read my new emails', 'mail'], ['मेरे नए ईमेल पढ़ो', 'mail'], ['Mere naye mail padho', 'mail'], ['Look at my calendar for tomorrow', 'calendar'], ['मेरा कैलेंडर देखो', 'calendar'], ['Put the list in my Google Drive', 'drive'],
    ['Tidy the folder on my PC', 'pc'], ['Read my mail and my calendar', 'mail,calendar'], ['Take the plans from OneDrive', 'onedrive'], ['Look into SharePoint', 'onedrive'],
    ['Look at the tender page', ''], ['Find out how the hard drive market does', ''], ['Write to the people who emailed', ''], ['Prices of a computer shop', ''],
  ] as const) assert.equal(of(goal), needs, goal)
  assert.equal(of('Tidy the plans', { needsComputer: true }), 'pc')
  assert.deepEqual([of('mail', { kind: 'deadlines' }), of('', { kind: 'mail' }), of('', { kind: 'folder' })], ['', 'mail', 'pc'])
})

test('without the sign-in it is made and marked, with what is missing; the mark goes when it is connected', { skip }, async () => {
  const m = await make()
  assert.deepEqual(m.missing, [{ need: 'mail', why: 'not-connected', says: 'Your Google mail is not connected', connect: 'google' }])
  assert.deepEqual(await shown(), [['mail', 'not-connected', 'google']])
  await google('openid')
  assert.deepEqual(await shown(), [['mail', 'connect-again', 'google']], 'Google is there, but not for mail')
  await google(MAIL)
  assert.deepEqual(await shown(), [])
  assert.deepEqual((await make()).missing, [])
})

test('mail at Outlook counts as mail, but not for a job that a new email starts; and an ended sign-in is named', { skip }, async () => {
  await r.t.q(`INSERT INTO "CoworkerMicrosoftFirm" ("organizationId","on","byUserId","changedAt") VALUES ('firm-a',true,'boss',now()) ON CONFLICT DO NOTHING`)
  await r.t.q(`INSERT INTO "CoworkerMicrosoft" ("organizationId","userId","parts","granted","refresh","since","createdAt","changedAt") VALUES ('firm-a','asha','{mail}','{mail}','v1:x',now(),now(),now())`)
  await make()
  assert.deepEqual(await shown(), [])
  assert.deepEqual((await make({ goal: 'Read the plans in my OneDrive', coworkerId: 'w08' })).missing.map((m) => [m.need, m.connect]), [['onedrive', 'microsoft']])
  await r.t.q(`UPDATE "CoworkerMicrosoft" SET "refresh" = NULL`)
  assert.deepEqual((await make()).missing.map((m) => [m.need, m.why, m.connect]), [['mail', 'connect-again', 'microsoft']])
  await r.t.q(`DELETE FROM "CoworkerMicrosoft"`)
  await r.t.q(`DELETE FROM "CoworkerMicrosoftFirm"`)
})

test('somebody else’s sign-in is no sign-in of mine', { skip }, async () => {
  await google(MAIL, 'ravi'); await google(MAIL, 'zoya', 'firm-b')
  assert.equal((await make()).missing.length, 1)
})

test('switched off for the firm, closed for the person: an admin must open it; over, it is said no more', { skip }, async () => {
  await google(MAIL)
  const { id } = await make()
  await r.t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','tool','mail','boss',now())`)
  assert.deepEqual(await shown(), [['mail', 'switched-off', 'admin']])
  await r.t.q(`UPDATE "CoworkerSwitch" SET "organizationId" = 'firm-b'`)
  assert.deepEqual(await shown(), [], 'a switch of another firm')
  await r.t.q(`INSERT INTO "CoworkerRight" ("id","organizationId","forKind","forId","what","except","byUserId","createdAt") VALUES ('x','firm-a','person','asha','tools:mail','{}','boss',now())`)
  assert.deepEqual(await shown(), [['mail', 'closed-for-you', 'admin']])
  await r.ok(r.post('asha', 'schedules/end', { id }))
  assert.deepEqual(await shown(), [])
})

test('the PC, and a service the firm added, named in the task', { skip }, async () => {
  await make({ goal: 'Tidy the plans', needsComputer: true })
  assert.deepEqual(await shown(), [['pc', 'not-connected', 'computer']])
  const pc = (id: string, u: string, kind: string): Promise<unknown> => r.t.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt") VALUES ($1,'firm-a',$2,$3,'PC',$1,now())`, id, u, kind)
  await pc('a', 'ravi', 'windows'); await pc('b', 'asha', 'chrome')
  assert.equal((await shown()).length, 1, 'not the browser, not a colleague’s')
  await pc('c', 'asha', 'windows')
  assert.deepEqual(await shown(), [])
  await r.t.q(`INSERT INTO "CoworkerPlugin" ("id","organizationId","kind","name","address","actions","status","version","createdBy","createdAt","changedAt") VALUES ('p','firm-a','service','Site Log','https://shop.example/','[]'::jsonb,'off',1,'boss',now(),now())`)
  await make({ goal: 'Read the site log and list what is open' })
  assert.deepEqual(await shown(), [['Site Log', 'switched-off', 'admin']])
  await r.t.q(`UPDATE "CoworkerPlugin" SET "status" = 'on'`)
  assert.deepEqual(await shown(), [])
})

test('made by a coworker: it hears what is missing, and the job stands', { skip }, async () => {
  const own = (now: () => number) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db })
  const heard: string[] = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Mails'; heard.push(JSON.stringify(h)); return h.turn === 1 ? [['schedules.create', { goal: base.goal, rule: base.rule, needsComputer: false }]] : 'It is made. Connect your mail first.' }, { more: (now) => own(now).filter((x) => x.id === 'schedules') })
  await w.job('Every day at 9 read my new emails and list the open ones')
  await w.drain(); await w.sayYes(); await w.drain()
  assert.deepEqual(await shown(), [['mail', 'not-connected', 'google']])
  assert.match(heard.at(-1)!, /cannotRunYet.{1,12}Your Google mail is not connected/)
})
