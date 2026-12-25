// What is wrong is told to one named person, once, and once more when it is over (S16). Real tables, no mail.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { Alerts, LIMITS, noticeSilence, wordsOf, type AlertKind } from '../../../lib/coworkers/alerts'
import { adminWorld, asha, boss, must, omar, ravi, why, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

const MIN = 60_000
const KINDS: readonly AlertKind[] = ['gate', 'door', 'line', 'worker', 'yes', 'money-80', 'money-100', 'model']

test('every kind has words for both moments, and none of them is long', () => {
  for (const kind of KINDS) for (const over of [false, true]) { const x = wordsOf({ kind, n: 1 }, over); assert.ok(x.title.length > 5 && x.title.length < 60 && x.body.length > 5 && x.body.length < 200, kind) }
})

describe('alerts', { skip }, () => {
  let w: AdminWorld
  let alerts: Alerts
  let there = true
  before(async () => { w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => {
    await w.clear(); there = true
    await w.q(`UPDATE "User" SET "isActive" = true, "role" = CASE WHEN "id" IN ('boss','zoya') THEN 'ADMIN' ELSE 'EMPLOYEE' END`)
    for (const t of ['CoworkerWorker', 'CoworkerFault']) await w.q(`DELETE FROM "${t}"`)
    alerts = new Alerts({ db: w.db, now: w.now, ping: async () => there })
    // Omar stands for RIG here.
    must(await alerts.name(omar, 'omar', true)); must(await alerts.name(boss, 'ravi'))
  })

  const heard = () => w.q<{ userId: string; title: string; body: string }>(`SELECT "userId","title","body" FROM "Notification" ORDER BY "createdAt","title"`)
  const titles = async () => (await heard()).map((n) => `${n.userId}: ${n.title}`)
  const later = async (minutes: number): Promise<void> => { w.clock.ms += minutes * MIN; await alerts.look() }
  const calls = async (n: number, status: string, over = {}): Promise<void> => { const jobId = await w.job(asha, 0); for (let i = 0; i < n; i++) await w.put('CoworkerModelCall', { organizationId: 'firm-a', jobId, userId: 'asha', modelId: 'qwen', requestKey: `k${Math.random()}`, status, reason: status === 'failed' ? 'TimeoutError' : null, reservedMicros: 0, costMicros: 0, createdAt: w.at(0), finishedAt: w.at(0), ...over }) }
  /** Looks twice, puts it right, and looks until it is over. Gives back everything that was told. */
  const story = async (putRight: () => Promise<unknown>): Promise<string[]> => {
    await alerts.look(); await later(1)
    await putRight()
    await later(1); assert.equal((await heard()).length, 1, 'it is not over at once')
    await later(LIMITS.calmMs / MIN); await later(1)
    return titles()
  }

  test('when all is well nobody hears anything', async () => {
    await calls(20, 'done'); await calls(4, 'failed')
    await w.job(asha, 0, { status: 'queued' })
    await alerts.look(); await later(1)
    assert.deepEqual([await heard(), await w.q(`SELECT 1 AS x FROM "CoworkerAlert"`)], [[], []])
  })

  test('the gate fails: RIG hears it once, and once when it is over', async () => {
    await w.q(`INSERT INTO "CoworkerFault" ("hour","part","kind","n","lastAt") VALUES ($1::timestamptz,'carry out','Error',4,$1::timestamptz), ($1::timestamptz,'job','Error',50,$1::timestamptz)`, w.at(0).toISOString())
    await alerts.look(); assert.deepEqual(await heard(), [], 'four are not five, and a job that failed is not the gate')
    await w.q(`UPDATE "CoworkerFault" SET "n" = 5 WHERE "part" = 'carry out'`)
    assert.deepEqual(await story(() => w.q(`DELETE FROM "CoworkerFault"`)), ['omar: Coworkers cannot carry things out', 'omar: Coworkers carry things out again'])
  })

  test('the models fail: half of at least five. What a person stopped does not count', async () => {
    await calls(9, 'failed', { reason: 'stopped' }); await calls(6, 'done'); await calls(5, 'failed')
    await alerts.look(); assert.deepEqual(await heard(), [])
    await calls(1, 'failed')
    assert.deepEqual(await story(() => calls(30, 'done')), ['omar: The models fail', 'omar: The models answer again'])
  })

  test('a model the firm added itself fails: its own person hears it, not RIG and not another firm', async () => {
    await w.put('CoworkerModel', { organizationId: 'firm-a', id: 'theirs', name: 'Theirs', address: 'https://models.example/v1', isPrivate: false, enabled: true, backupId: null, contextTokens: 8000, maxOutput: 1000 })
    await calls(5, 'failed', { modelId: 'theirs' })
    await alerts.look()
    assert.deepEqual(await titles(), ['ravi: The models fail'])
    assert.match((await heard())[0]!.body, /look whether its key still works/)
  })

  test('the line grows: five that wait for five minutes, or one for half an hour', async () => {
    const wait = (minutes: number) => w.job(asha, minutes / 1440, { status: 'queued' })
    for (let i = 0; i < 4; i++) await wait(6)
    await alerts.look(); assert.deepEqual(await heard(), [])
    await wait(6)
    assert.deepEqual(await story(() => w.q(`DELETE FROM "CoworkerJob"`)), ['omar: Jobs wait too long', 'omar: The line is short again'])
    await w.q(`DELETE FROM "Notification"`); await wait(31); await alerts.look()
    assert.deepEqual(await titles(), ['omar: Jobs wait too long'])
  })

  test('a card waits too long: the firm’s own person hears for whom, not what it is about', async () => {
    const card = async (who: typeof asha, over = {}) => w.put('CoworkerAction', { organizationId: who.orgId, jobId: await w.job(who, 0, { status: 'waiting' }), tool: 'mail', action: 'send', risk: 'S', status: 'waiting', hash: 'a'.repeat(64), summary: 'SECRET', createdAt: w.at(0.2), expiresAt: w.at(-1), finishedAt: null, seniorUserId: null, approvedBy: null, approvedAt: null, undoes: null, sameAs: null, fit: 'fits', ...over }, 'SECRET')
    await card(asha, { createdAt: w.at(0.1) }); await card(asha, { expiresAt: w.at(0.01) })
    await alerts.look(); assert.deepEqual(await heard(), [], 'too short, and one that has run out')
    await card(asha, { seniorUserId: 'meera' }); await card(zoya)
    await alerts.look(); await later(1)
    assert.deepEqual((await titles()).sort(), ['ravi: Something waits for a yes', 'zoya: Something waits for a yes'])
    const all = await heard()
    assert.match(all.find((n) => n.userId === 'ravi')!.body, /^1 request has waited for more than 4 hours\. They wait for Meera\./)
    assert.doesNotMatch(all.find((n) => n.userId === 'zoya')!.body, /Meera/)
    assert.doesNotMatch(JSON.stringify([all, await w.q(`SELECT * FROM "CoworkerAlert"`)]), /SECRET/)
  })

  test('money: at 80 and at 100 percent of the month, each once; a job refused for it counts as used up', async () => {
    await w.put('CoworkerBudget', { organizationId: 'firm-a', scope: 'firm', target: '*', limitMicros: 1000 })
    await calls(1, 'done', { costMicros: 790 }); await calls(1, 'done', { costMicros: 5000, createdAt: w.at(40) })
    await alerts.look(); assert.deepEqual(await heard(), [], 'last month does not count')
    await calls(1, 'done', { costMicros: 60 }); await alerts.look(); await later(1)
    assert.deepEqual(await titles(), ['ravi: Most of the money is used'])
    await calls(1, 'running', { costMicros: null, reservedMicros: 150, finishedAt: null }); await later(1); await later(1)
    assert.deepEqual(await titles(), ['ravi: Most of the money is used', 'ravi: The money for models is used up'])
    await w.q(`UPDATE "CoworkerBudget" SET "limitMicros" = 100000 WHERE "scope" = 'firm'`)
    await later(1); await later(6)
    assert.deepEqual((await titles()).slice(2).sort(), ['ravi: The money is fine again', 'ravi: There is money for models again'])
  })

  test('our own model machine: three misses in a row, and one answer in between starts the count again', async () => {
    there = false; await alerts.look(); await later(1)
    there = true; await later(1); there = false; await later(1); await later(1)
    assert.deepEqual(await heard(), [])
    await later(1)
    assert.deepEqual(await titles(), ['omar: Our own model does not answer'])
    there = true; await later(1); await later(6)
    assert.deepEqual(await titles(), ['omar: Our own model does not answer', 'omar: Our own model answers again'])
  })

  test('a model that is off at this time of day is no fault: not its silence, not its failed calls, not the jobs that wait for it', async () => {
    // It is 9:30 in India. This one is on from the evening to 8:55.
    await w.q(`UPDATE "CoworkerModel" SET "settings" = '{"hours":{"from":"18:07","to":"08:55"}}' WHERE "id" = 'qwen'`)
    there = false
    await calls(6, 'failed')
    for (let i = 0; i < 6; i++) await w.job(asha, 0.1, { status: 'queued', statusReason: 'waiting-for-model', answer: null, notBefore: w.at(-1) })
    for (let i = 0; i < 5; i++) await later(1)
    assert.deepEqual(await titles(), [])
    // On since 18:07: a quarter of an hour to wake up, then it counts.
    w.clock.ms = Date.parse('2026-12-23T12:38:00Z')
    for (let i = 0; i < 5; i++) await later(1)
    assert.deepEqual(await titles(), [])
    w.clock.ms += 15 * MIN
    await alerts.look(); await later(1); await later(1)
    assert.deepEqual(await titles(), ['omar: Our own model does not answer'])
    await w.q(`UPDATE "CoworkerModel" SET "settings" = '{}' WHERE "id" = 'qwen'`)
  })

  test('the worker is silent: the web app notices it, and never when none was ever started', async () => {
    assert.equal(await noticeSilence(w.db, w.now()), false)
    await w.q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ('w1','1.0',$1::timestamptz,$1::timestamptz)`, w.at(0).toISOString())
    w.clock.ms += 2 * MIN; assert.equal(await noticeSilence(w.db, w.now()), false)
    w.clock.ms += 2 * MIN; assert.deepEqual([await noticeSilence(w.db, w.now()), await noticeSilence(w.db, w.now())], [true, true])
    assert.deepEqual(await titles(), ['omar: Coworkers stand still'])
    // A worker that looks around does not end this one: it is the web app's.
    await w.q(`UPDATE "CoworkerWorker" SET "seenAt" = $1::timestamptz`, w.at(0).toISOString())
    await noticeSilence(w.db, w.now()); w.clock.ms += 6 * MIN
    await w.q(`UPDATE "CoworkerWorker" SET "seenAt" = $1::timestamptz`, w.at(0).toISOString())
    await noticeSilence(w.db, w.now())
    assert.deepEqual(await titles(), ['omar: Coworkers stand still', 'omar: Coworkers work again'])
    // Stopped on purpose, for a new build: ten minutes.
    await w.q(`UPDATE "CoworkerWorker" SET "stoppedAt" = $1::timestamptz`, w.at(0).toISOString())
    w.clock.ms += 9 * MIN; assert.equal(await noticeSilence(w.db, w.now()), false)
    w.clock.ms += 2 * MIN; assert.equal(await noticeSilence(w.db, w.now()), true)
  })

  test('what comes and goes is told once, two workers tell it once, and nobody named means it waits', async () => {
    await w.q(`DELETE FROM "CoworkerAlertTo" WHERE "organizationId" = '*'`)
    there = false; for (let i = 0; i < 3; i++) await later(1)
    assert.deepEqual([await heard(), (await alerts.showRig(omar)).open.length], [[], 1])
    must(await alerts.name(omar, 'omar', true)); await later(1)
    assert.equal((await heard()).length, 1)
    for (let i = 0; i < 6; i++) { there = !there; await later(1); if (!there) for (let k = 0; k < 2; k++) await later(1) }
    assert.equal((await heard()).length, 1, 'good for a moment is not over')
    await w.q(`DELETE FROM "Notification"`); await calls(10, 'failed')
    await Promise.all(Array.from({ length: 4 }, () => new Alerts({ db: w.db, now: w.now }).look()))
    assert.deepEqual(await titles(), ['omar: The models fail'])
  })

  test('the named person left: an admin hears it. Only an admin names someone, and only from the own firm', async () => {
    assert.deepEqual([why(await alerts.name(asha, 'asha')), why(await alerts.name(boss, 'zoya'))], ['not-allowed', 'not-found'])
    await w.q(`UPDATE "User" SET "isActive" = false WHERE "id" = 'ravi'`)
    assert.equal(why(await alerts.name(boss, 'ravi')), 'not-found')
    await w.put('CoworkerBudget', { organizationId: 'firm-a', scope: 'firm', target: '*', limitMicros: 100 }); await calls(1, 'done', { costMicros: 85 })
    await alerts.look()
    assert.deepEqual(await titles(), ['boss: Most of the money is used'])
    const [seen, other] = [(await alerts.show(boss))!, (await alerts.show(zoya))!]
    assert.deepEqual([seen.open.map((a) => [a.kind, a.told]), seen.to, other.open, await alerts.show(ravi), await alerts.show(asha)], [[['money-80', 'Boss']], null, [], null, null])
  })

  test('old ones are cleaned away after 90 days, open ones stay', async () => {
    await w.put('CoworkerAlert', { organizationId: 'firm-a', kind: 'yes', target: 'old', overAt: w.at(91), calmSince: null, toldAt: null, overToldAt: null }); await w.put('CoworkerAlert', { organizationId: 'firm-a', kind: 'yes', target: 'new', overAt: w.at(89) })
    await new Alerts({ db: w.db, now: w.now }).look()
    assert.deepEqual((await w.q<{ target: string }>(`SELECT "target" FROM "CoworkerAlert"`)).map((x) => x.target), ['new'])
  })
})
