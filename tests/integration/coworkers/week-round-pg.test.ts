// Once a week Forge looks round for one person: only what is open and was not told before, never for somebody who is away,
// and off with one press.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { mondayOf, weekRound, type WeekView } from '../../../lib/coworkers/week-round'
import { skip } from './harness'
import { routeWorld, type Routes, type User, whoIs } from './route-world'

let r: Routes
const DAY = 86_400_000
/** Monday 4 January 2027, 10:00 in India. */
const MONDAY = Date.parse('2027-01-04T04:30:00Z')
const TABLES = ['CoworkerWeekRound', 'CoworkerAction', 'CoworkerMessage', 'CoworkerJob', 'CoworkerSchedule', 'CoworkerReplyWait', 'CoworkerReminder', 'CoworkerSwitch', 'Notification']
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of TABLES) await r.t.q(`DELETE FROM "${x}"`) })

const ago = (days: number, from = MONDAY): string => new Date(from - days * DAY).toISOString()
const look = (at = MONDAY, here = true): Promise<number> => weekRound(r.t.db, new Date(at), async () => here)
const bells = (u: User = 'asha') => r.t.q<{ title: string; body: string; linkTo: string }>(`SELECT "title","body","linkTo" FROM "Notification" WHERE "userId" = $1 ORDER BY "createdAt","id"`, u)
const seen = (u: User = 'asha'): Promise<WeekView> => r.ok<WeekView>(r.get(u, 'week'))
async function job(id: string, o: { u?: User; days?: number; status?: string; why?: string | null; scheduleId?: string; goal?: string } = {}): Promise<void> {
  const w = whoIs(o.u ?? 'asha')
  await r.t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","statusReason","scheduleId","maxSteps","deadlineAt","createdAt","updatedAt") VALUES ($1,$2,$3,'w01',$4,$5,$6,$7,9,now(),$8::timestamptz,$8::timestamptz)`, id, w.orgId, w.userId, o.goal ?? `Task ${id}`, o.status ?? 'done', o.why ?? null, o.scheduleId ?? null, ago(o.days ?? 8))
}
async function card(id: string, jobId: string, o: { tool?: string; action?: string; days?: number; status?: string; u?: User } = {}): Promise<void> {
  await r.t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","risk","summary","status","createdAt","expiresAt") VALUES ($1,$2,$3,$1,$4,$5,'{}'::jsonb,repeat('a',64),'D',$6,$7,$8::timestamptz,$8::timestamptz + interval '3 days')`, id, whoIs(o.u ?? 'asha').orgId, jobId, o.tool ?? 'person', o.action ?? 'ask', `Do ${id}`, o.status ?? 'expired', ago(o.days ?? 8))
}
async function repeat(id: string, status: string, why: string | null, u: User = 'asha'): Promise<void> {
  const w = whoIs(u)
  await r.t.q(`INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","kind","goal","coworkerId","modelId","rule","status","statusReason","createdAt") VALUES ($1,$2,$3,'job',$4,'w01','qwen','{"every":"day","time":"08:00"}'::jsonb,$5,$6,now())`, id, w.orgId, w.userId, `Every day ${id}`, status, why)
}

test('a question open for 8 days and nothing else: one bell; next week the same: none', { skip }, async () => {
  await job('j1', { goal: 'Write the offer for the school' })
  await card('q1', 'j1')
  assert.equal(await look(), 1)
  const [b, ...more] = await bells()
  assert.equal(more.length, 0)
  assert.deepEqual([b!.title, b!.body, b!.linkTo], ['One thing is still open', 'A question has been open for 8 days: "Write the offer for the school"', '/dashboard/coworkers?week=1'])
  assert.equal(await look(MONDAY + 3_600_000), 0, 'the same week')
  assert.equal(await look(MONDAY + 7 * DAY), 0, 'told already')
  assert.equal((await bells()).length, 1)
  assert.deepEqual((await seen()).lines, [], 'and it no longer stands there')
})

test('all clear: no bell, and a part never used rings none by itself', { skip }, async () => {
  await job('j1')
  assert.equal(await look(), 0)
  assert.deepEqual([await bells(), (await seen()).lines, (await seen()).week], [[], [], '2027-01-04'])
})

test('away for 30 days: none, also when much is open', { skip }, async () => {
  await job('j1', { days: 31, status: 'paused', why: 'x' })
  await card('q1', 'j1', { days: 5 })
  // A repeating job is no sign that the person is there.
  await repeat('s1', 'paused', 'failed-many-times')
  await job('run', { days: 2, status: 'failed', scheduleId: 's1' })
  assert.equal(await look(), 0)
  await r.t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ('m','firm-a','run','person','Why?',$1::timestamptz)`, ago(1))
  assert.equal(await look(), 1, 'they wrote yesterday')
})

test('everything that is open, each once and with its place; one part never used stands below it', { skip }, async () => {
  await job('j1'); await card('q1', 'j1')
  await job('j2'); await card('c1', 'j2', { tool: 'mail', action: 'send', days: 7 })
  await job('j3', { status: 'paused', why: 'limit' })
  await repeat('s1', 'paused', 'failed-many-times'); await repeat('s2', 'on', null)
  await job('r1', { days: 3, status: 'failed', scheduleId: 's2' }); await job('r2', { days: 2, status: 'failed', scheduleId: 's2' })
  await r.t.q(`INSERT INTO "CoworkerReplyWait" ("id","organizationId","userId","name","address","about","quote","state","since","lateAt","createdAt") VALUES ('w1','firm-a','asha','Ravi','ravi@build.example','Q-184','x','waiting',now(),$1::timestamptz,now())`, ago(4))
  assert.equal(await look(), 1)
  const { lines } = await seen()
  assert.deepEqual(lines.map((l) => [l.kind, l.link.split('?')[1]]), [['question', 'job=j1'], ['yes', 'job=j2'], ['still', 'job=j3'], ['repeat', 'repeat=s1'], ['repeat', 'repeat=s2'], ['answer', 'awaited=1&id=w1'], ['tip', 'reminders=1']])
  assert.match(lines[4]!.text, /broke 2 times in the last week/)
  const [b] = await bells()
  assert.equal(b!.title, '6 things are still open')
  assert.match(b!.body, /And 3 more\.$/)
  // A new thing next week is told, and only that.
  await job('j9', { days: -4 }); await card('q9', 'j9', { days: -4 })
  assert.equal(await look(MONDAY + 7 * DAY), 1)
  assert.deepEqual((await seen()).lines.filter((l) => l.kind !== 'tip').map((l) => l.link.split('?')[1]), ['job=j9'])
})

test('settled in another way: no line', { skip }, async () => {
  await job('wrote'); await card('q1', 'wrote')
  await r.t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ('m','firm-a','wrote','person','Leave it',$1::timestamptz)`, ago(2))
  await job('again'); await card('c1', 'again', { tool: 'mail', action: 'send' }); await card('c2', 'again', { tool: 'mail', action: 'send', days: 7, status: 'done' })
  await job('ended', { status: 'stopped', why: 'You stopped it.' }); await card('q3', 'ended')
  await job('young'); await card('q4', 'young', { days: 1, status: 'waiting' })
  await repeat('own', 'paused', null)
  await repeat('fine', 'on', null); await job('f1', { days: 3, status: 'failed', scheduleId: 'fine' }); await job('f2', { days: 2, scheduleId: 'fine' })
  assert.equal(await look(), 0)
  assert.deepEqual((await seen()).lines, [])
})

test('a job that stands still because of its question is one line, not two', { skip }, async () => {
  await job('j1', { status: 'paused', why: 'x' }); await card('q1', 'j1')
  await look()
  assert.deepEqual((await seen()).lines.filter((l) => l.kind !== 'tip').map((l) => l.kind), ['question'])
})

test('only from 9 to 18 in India; a machine that was off on Monday looks on the next day; across the end of the year', { skip }, async () => {
  await job('j1'); await card('q1', 'j1')
  for (const h of ['03:29', '12:30', '20:00']) assert.equal(await look(Date.parse(`2027-01-04T${h}:00Z`)), 0, h)
  assert.equal(await look(MONDAY + DAY), 1)
  assert.deepEqual([mondayOf(new Date('2027-01-03T18:29:00Z')), mondayOf(new Date('2027-01-03T18:30:00Z')), mondayOf(new Date('2027-01-01T06:00:00Z'))], ['2026-12-28', '2027-01-04', '2026-12-28'])
})

test('off with one press, on again with another; and that is only one’s own', { skip }, async () => {
  for (const u of ['asha', 'ravi'] as const) { await job(`j-${u}`, { u }); await card(`q-${u}`, `j-${u}`, { u }) }
  await r.ok(r.post('asha', 'week', { on: false }))
  assert.deepEqual([(await seen()).on, (await seen('ravi')).on], [false, true])
  assert.equal(await look(), 1)
  assert.deepEqual([(await bells()).length, (await bells('ravi')).length], [0, 1])
  assert.deepEqual((await seen()).lines, [])
  await r.ok(r.post('asha', 'week', { on: true }))
  assert.equal(await look(), 1)
  assert.equal((await r.post(null, 'week', { on: false })).status, 401)
  assert.equal((await r.post('asha', 'week', { on: 'no' })).status, 400)
})

test('switched off, or told by another worker, while the round was on its way: no bell', { skip }, async () => {
  await job('j1'); await card('q1', 'j1')
  for (const [set, week] of [[true, null], [false, '2027-01-04']] as const) {
    await r.t.q(`DELETE FROM "CoworkerWeekRound"`)
    let first = true
    const db = { ...r.t.db, tx: async <T>(f: Parameters<typeof r.t.db.tx<T>>[0]): Promise<T> => {
      const got = await r.t.db.tx(f)
      if (first) { first = false; await r.t.q(`INSERT INTO "CoworkerWeekRound" ("organizationId","userId","off","week") VALUES ('firm-a','asha',$1,$2)`, set, week) }
      return got
    } }
    assert.equal(await weekRound(db, new Date(MONDAY), async () => true), 0, String(week))
  }
  assert.deepEqual(await bells(), [])
})

test('an answer that is late and has its reminder is not told; a part never used is named once', { skip }, async () => {
  await job('j1'); await card('q1', 'j1')
  await r.t.q(`INSERT INTO "CoworkerReplyWait" ("id","organizationId","userId","name","address","about","quote","state","since","lateAt","nudgeJobId","createdAt") VALUES ('w1','firm-a','asha','Ravi','ravi@build.example','Q-184','x','waiting',now(),$1::timestamptz,'j1',now())`, ago(4))
  await look()
  assert.deepEqual((await seen()).lines.map((l) => l.key), ['card:q1', 'tip:repeat'])
  await job('j2', { days: -4 }); await card('q2', 'j2', { days: -4 })
  await look(MONDAY + 7 * DAY)
  assert.deepEqual((await seen()).lines.map((l) => l.key), ['card:q2', 'tip:remind'])
})

test('somebody who left, or whom an admin stopped, hears nothing; two workers at once ring once', { skip }, async () => {
  await job('j1'); await card('q1', 'j1')
  assert.equal(await look(MONDAY, false), 0)
  await r.t.q(`DELETE FROM "CoworkerWeekRound"`)
  await r.t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','person','asha','boss',now())`)
  assert.equal(await look(), 0)
  await r.t.q(`DELETE FROM "CoworkerSwitch"`); await r.t.q(`DELETE FROM "CoworkerWeekRound"`)
  const rang = await Promise.all([look(), look(), look()])
  assert.equal(rang.reduce((a, b) => a + b, 0), 1)
  assert.equal((await bells()).length, 1)
})
