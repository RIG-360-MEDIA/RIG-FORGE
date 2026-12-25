// One broken repeating job must never stop the others: not those of the same person, not those of another firm.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { CoworkerDb, Query } from '../../../lib/coworkers/db'
import { Schedules } from '../../../lib/coworkers/schedules'
import type { Rule } from '../../../lib/coworkers/when'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let now = 0
const clock = () => now
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
const daily: Rule = { every: 'day', time: '10:00' }
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@example.com`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{chat,tools}',true)`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  now = Date.parse('2026-12-22T04:00:00Z') // 9:30 in India
  for (const table of ['Notification', 'CoworkerRecord', 'CoworkerSchedule']) await t.q(`DELETE FROM "${table}"`).catch(() => {})
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done'`)
})

const schedules = (more: Partial<ConstructorParameters<typeof Schedules>[0]> = {}) => new Schedules({ db: t.db, now: clock, ...more })
const make = async (who: typeof asha, goal: string, time = '10:00'): Promise<string> => {
  const r = await schedules().create(who, { kind: 'job', goal, coworkerId: 'w01', modelId: 'qwen', projectId: null, rule: { every: 'day', time }, needsComputer: false })
  assert.ok(r.ok, JSON.stringify(r))
  return r.id
}
const spoil = (id: string, rule: unknown = { every: 'fortnight' }) => t.q(`UPDATE "CoworkerSchedule" SET "rule" = $2::jsonb WHERE "id" = $1`, id, JSON.stringify(rule))
const row = async (id: string) => (await t.q<{ status: string; statusReason: string | null; nextAt: Date | null; faults: number }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!
const jobs = async (id: string) => (await t.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "scheduleId" = $1`, id)).length
const bells = (who: typeof asha) => t.q<{ title: string; body: string; linkTo: string }>(`SELECT "title","body","linkTo" FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "createdAt"`, who.orgId, who.userId)

test('a repeating job that cannot be read is set aside, its owner hears it once, and everybody else’s jobs start', { skip }, async () => {
  const broken = await make(asha, 'Read the tender page', '09:45')
  const [mine, other] = [await make(asha, 'Weekly report', '09:50'), await make(zoya, 'Site list', '09:55')]
  await spoil(broken)
  now = Date.parse('2026-12-22T04:35:00Z')
  const problems: string[] = []
  assert.equal(await schedules({ onError: (part) => problems.push(part) }).startDue(), 2, 'both good ones start')
  assert.deepEqual([await jobs(broken), await jobs(mine), await jobs(other)], [0, 1, 1])
  assert.deepEqual([(await row(broken)).status, (await row(broken)).statusReason, (await row(broken)).nextAt], ['paused', 'could-not-be-read', null])
  assert.equal(problems.length, 1)
  assert.equal(await schedules().startDue(), 0)
  const heard = await bells(asha)
  assert.equal(heard.length, 1)
  assert.match(heard[0]!.title, /stopped/i)
  assert.match(heard[0]!.body, /Read the tender page/)
  assert.ok(!/json|parse|zod|error|exception/i.test(heard[0]!.title + heard[0]!.body), 'plain words')
  assert.deepEqual([await bells(ravi), await bells(zoya)], [[], []], 'nobody else hears it')
})

test('several workers at once: set aside once, told once', { skip }, async () => {
  const broken = await make(asha, 'Read the tender page', '09:45')
  const good = await make(zoya, 'Site list', '09:55')
  await spoil(broken, null)
  now = Date.parse('2026-12-22T04:35:00Z')
  const done = await Promise.all(Array.from({ length: 6 }, () => schedules().startDue()))
  assert.equal(done.reduce((a, b) => a + b), 1)
  assert.equal(await jobs(good), 1)
  assert.equal((await bells(asha)).length, 1)
})

test('two workers meet the same broken job at the same moment: counted once, told once', { skip }, async () => {
  const weak = await make(asha, 'Weak one', '09:45')
  now = Date.parse('2026-12-22T04:35:00Z')
  await t.q(`UPDATE "CoworkerSchedule" SET "faults" = 1 WHERE "id" = $1`, weak)
  // The first worker has let go of the row and not yet set it aside. The second one takes it, breaks too, and is quicker.
  const slow = shaky('Weak one', 9)
  let turn = 0
  const late: CoworkerDb = { tx: async (fn) => { if (++turn === 2) await schedules({ db: shaky('Weak one', 9) }).startDue(); return slow.tx(fn) } }
  await schedules({ db: late }).startDue()
  assert.deepEqual([(await row(weak)).faults, (await row(weak)).status, (await bells(asha)).length], [2, 'on', 0])
})

test('the owner still sees the whole list, can remove the broken one, and cannot turn it on as it is', { skip }, async () => {
  const [broken, good] = [await make(asha, 'Broken one'), await make(asha, 'Good one')]
  await spoil(broken)
  const list = await schedules().list(asha)
  assert.deepEqual(list.map((s) => [s.goal, s.rule, s.when]).sort(), [['Broken one', null, 'It is not known when'], ['Good one', daily, 'Every day at 10 am']])
  assert.equal(await schedules().turn(asha, broken, true), false)
  assert.equal(await schedules().turn(asha, broken, false), true)
  assert.equal(await schedules().remove(asha, broken), true)
  assert.deepEqual((await schedules().list(asha)).map((s) => s.id), [good])
})

/** A database where starting one job fails, `times` times, as if a line broke in the middle. */
const shaky = (goal: string, times: number): CoworkerDb => {
  let left = times
  return { tx: (fn) => t.db.tx((q) => fn((async (sql: string, ...a: unknown[]) => {
    if (/INSERT INTO "CoworkerJob"/.test(sql) && a.includes(goal) && left-- > 0) throw new Error('the line broke')
    return q(sql, ...a)
  }) as Query)) } as CoworkerDb
}

test('a fault that passes: tried again ten minutes later, nothing lost, nobody troubled', { skip }, async () => {
  const [weak, good] = [await make(asha, 'Weak one', '09:45'), await make(zoya, 'Site list', '09:55')]
  now = Date.parse('2026-12-22T04:35:00Z')
  const s = schedules({ db: shaky('Weak one', 1) })
  assert.equal(await s.startDue(), 1)
  assert.deepEqual([await jobs(weak), await jobs(good)], [0, 1])
  assert.deepEqual([(await row(weak)).status, (await row(weak)).statusReason, (await row(weak)).nextAt?.getTime()], ['on', 'trying-again', now + 600_000])
  assert.equal(await s.startDue(), 0, 'not at once')
  now += 600_000
  assert.equal(await s.startDue(), 1)
  assert.deepEqual([await jobs(weak), (await row(weak)).statusReason, (await row(weak)).faults], [1, null, 0])
  assert.equal((await t.q<{ dueAt: Date }>(`SELECT "dueAt" FROM "CoworkerJob" WHERE "scheduleId" = $1`, weak))[0]!.dueAt.toISOString(), '2026-12-22T04:15:00.000Z', 'still the turn it was meant for')
  assert.deepEqual(await bells(asha), [])
})

test('a fault that stays: after three tries it is set aside and the owner hears it', { skip }, async () => {
  const weak = await make(asha, 'Weak one', '09:45')
  now = Date.parse('2026-12-22T04:35:00Z')
  const s = schedules({ db: shaky('Weak one', 99) })
  for (let i = 0; i < 3; i++) { assert.equal((await row(weak)).status, 'on', `try ${i}`); await s.startDue(); now += 600_000 }
  assert.deepEqual([(await row(weak)).status, (await row(weak)).statusReason], ['paused', 'could-not-start'])
  assert.equal((await bells(asha)).length, 1)
  assert.equal(await schedules().turn(asha, weak, true), true, 'turning it on gives it a new chance')
  assert.deepEqual([(await row(weak)).faults, (await row(weak)).statusReason], [0, null])
})

test('the database is away: the round ends with the fault, and nothing is paused', { skip }, async () => {
  const good = await make(asha, 'Good one', '09:45')
  now = Date.parse('2026-12-22T04:35:00Z')
  await assert.rejects(schedules({ db: { tx: async () => { throw new Error('no database') } } as CoworkerDb }).startDue(), /no database/)
  assert.equal((await row(good)).status, 'on')
  assert.equal(await schedules().startDue(), 1)
})

test('the bell not working does not bring the broken one back', { skip }, async () => {
  const broken = await make(asha, 'Read the tender page', '09:45')
  const good = await make(zoya, 'Site list', '09:55')
  await spoil(broken)
  now = Date.parse('2026-12-22T04:35:00Z')
  const noBell = { tx: (fn: (q: Query) => Promise<unknown>) => t.db.tx((q) => fn((async (sql: string, ...a: unknown[]) => { if (/INTO "Notification"/.test(sql)) throw new Error('no bell'); return q(sql, ...a) }) as Query)) } as CoworkerDb
  const problems: string[] = []
  assert.equal(await schedules({ db: noBell, onError: (p) => problems.push(p) }).startDue(), 1)
  assert.deepEqual([(await row(broken)).status, await jobs(good)], ['paused', 1])
  assert.equal(problems.length, 2, 'the fault and the bell are both reported')
})
