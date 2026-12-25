// After a restore, with a real copy that is really put back: a way in that was closed since the copy, and work that was
// stopped or made smaller since, do not come back by themselves. Whoever it belongs to hears it once and says go.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { bookInMemory } from '../../../lib/coworkers/book'
import { signCall } from '../../../lib/coworkers/call-sign'
import { Callers } from '../../../lib/coworkers/callers'
import { takeCall, type Taken } from '../../../lib/coworkers/calls'
import { House } from '../../../lib/coworkers/house'
import { MailStarts } from '../../../lib/coworkers/mail-starts'
import { Plugins } from '../../../lib/coworkers/plugins'
import { Schedules } from '../../../lib/coworkers/schedules'
import { adminWorld, asha, boss, meera, must, omar, ravi, why, type AdminWorld } from './admin-world'
import { skip } from './harness'

describe('what was closed since the copy', { skip }, () => {
  let w: AdminWorld
  let house: House
  const problems: string[] = []
  before(async () => { process.env.FIELD_ENCRYPTION_KEY ??= 'only for this test'; w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.clear(); await w.q(`DELETE FROM "CoworkerBeat"`); problems.length = 0; house = new House({ db: w.db, book: bookInMemory(), version: 'test', now: w.now, canLook: () => false, onError: (part) => problems.push(part) }) })

  const start = (id: string, who: { orgId: string; userId: string }, over: Record<string, unknown> = {}) => w.put('CoworkerMailStart', { id, organizationId: who.orgId, userId: who.userId, from: 'city@tenders.example', words: null, goal: 'Read it', coworkerId: 'w08', modelId: 'qwen', projectId: null, status: 'on', statusReason: null, since: w.at(3), lastAt: null, ...over })
  const repeat = (id: string, over: Record<string, unknown> = {}) => w.put('CoworkerSchedule', { id, organizationId: 'firm-a', userId: 'asha', kind: 'job', goal: 'Write the letter', status: 'on', statusReason: null, coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, nextAt: w.at(-1), dueAt: null, lastAt: null, needsComputer: false, watch: null, state: null, ...over })
  const later = async (times = 1): Promise<void> => { for (let i = 0; i < times; i++) { w.clock.ms += 31_000; await house.beat() } }
  /** The copy is made, something happens, and the copy is put back. */
  const restored = async (since: () => Promise<void> = async () => undefined): Promise<void> => {
    await house.start(); await house.beat()
    const putBack = await w.copy()
    await since(); await later(3)
    await putBack(); await later()
    assert.equal(await house.mayWork(), true)
    assert.deepEqual(problems, [])
  }
  const bells = async (userId: string) => (await w.q<{ title: string; body: string }>(`SELECT "title","body" FROM "Notification" WHERE "userId" = $1 ORDER BY "title"`, userId))
  const one = async (table: string, id: string) => (await w.q<Record<string, unknown>>(`SELECT * FROM "${table}" WHERE "id" = $1`, id))[0]

  test('a firm in which only an email starts jobs is reached too', async () => {
    assert.equal(await w.count('CoworkerRecord', 'firm-b'), 0)
    await start('m-b', omar)
    await restored()
    const m = await one('CoworkerMailStart', 'm-b')
    assert.deepEqual([m!.status, m!.statusReason], ['paused', 'restored'])
    assert.equal((await bells('omar')).length, 1)
  })

  test('an address for other programs is paused, and its old key never works again', async () => {
    const callers = new Callers({ db: w.db, now: w.now })
    const input = { name: 'Portal', goal: 'Look at the tender', coworkerId: 'w03', modelId: null, projectId: null, fits: [], thing: null, askMe: false }
    const [a, waiting, gone] = [must(await callers.add(asha, input)), must(await callers.add(ravi, input)), must(await callers.add(meera, input))]
    must(await callers.accept(boss, a.id)); must(await callers.end(meera, gone.id))
    const call = (key: string, n: number): Promise<Taken> => {
      const [body, time] = [Buffer.from('{}'), String(Math.floor(w.now() / 1000))]
      return takeCall({ db: w.db, stillHere: async () => true, now: w.now }, a.id, { id: `c${n}`, time, signature: signCall(key, `c${n}`, time, body) }, body)
    }
    assert.equal(await call(a.key, 1), 'taken')
    await restored(async () => { must(await callers.newKey(asha, a.id)) })
    assert.equal(await call(a.key, 2), 'no')
    assert.equal(why(await callers.pause(asha, a.id, true)), 'needs-a-new-key')
    assert.equal(why(await callers.pause(boss, a.id, true)), 'needs-a-new-key', 'an admin cannot bring the old key back either')
    assert.equal(await call(a.key, 3), 'no')
    const seen = (await callers.list(asha)).callers[0]!
    assert.deepEqual([seen.status, seen.needsKey], ['paused', true])
    const { key } = must(await callers.newKey(asha, a.id))
    assert.equal(await call(key, 4), 'no', 'it stays paused until its person says go')
    must(await callers.pause(asha, a.id, true))
    assert.deepEqual([await call(a.key, 5), await call(key, 6)], ['no', 'taken'])
    assert.equal((await callers.list(asha)).callers[0]!.needsKey, false)
    // One that an admin had not let in yet needs a new key too; one that was ended stays so.
    assert.deepEqual([(await one('CoworkerCaller', waiting.id))!.status, (await callers.list(ravi)).callers[0]!.needsKey], ['proposed', true])
    assert.equal((await one('CoworkerCaller', gone.id))!.status, 'ended')
    assert.match((await bells('asha')).map((b) => b.body).join(), /new key/)
    assert.deepEqual([(await bells('ravi')).length, (await bells('meera')).length], [1, 0])
  })

  test('the websites it was signed in to are signed out, and the person knows', async () => {
    const site = (user: string, name: string) => w.put('CoworkerSiteSignIn', { organizationId: 'firm-a', userId: user, site: name, locked: 'v1:x', usedAt: null, expiresAt: w.at(-20) })
    await site('asha', 'portal.example'); await site('asha', 'bank.example'); await site('ravi', 'portal.example')
    await restored(async () => { await w.q(`DELETE FROM "CoworkerSiteSignIn" WHERE "site" = 'bank.example'`) })
    assert.equal(await w.count('CoworkerSiteSignIn', 'firm-a'), 0)
    for (const u of ['asha', 'ravi']) { const b = await bells(u); assert.equal(b.length, 1, u); assert.match(b[0]!.body, /signed in to/) }
  })

  test('emails that start jobs and repeating jobs wait until their person says go, and then begin from today', async () => {
    await start('m1', asha); await start('m2', asha, { from: 'x@tenders.example' }); await start('m3', asha, { from: 'y@tenders.example', status: 'paused' })
    await repeat('s1'); await repeat('s2', { status: 'paused', statusReason: 'results-not-read', nextAt: null }); await repeat('s3', { userId: 'ravi', rule: { every: 'once', on: '2026-12-22', time: '09:00' } })
    await repeat('w1', { kind: 'page', rule: { every: 'hours', hours: 2 }, watch: { what: 'page', address: 'https://tenders.example/', title: 'T', words: [], then: 'tell' } })
    const [mails, plans] = [new MailStarts({ db: w.db, now: w.now }), new Schedules({ db: w.db, now: w.now })]
    await restored(async () => { await mails.turn(asha, 'm1', false); await mails.remove(asha, 'm2'); await plans.turn(asha, 's1', false) })
    assert.deepEqual(await w.q(`SELECT "id","status","statusReason" FROM "CoworkerMailStart" ORDER BY "id"`), [{ id: 'm1', status: 'paused', statusReason: 'restored' }, { id: 'm2', status: 'paused', statusReason: 'restored' }, { id: 'm3', status: 'paused', statusReason: null }])
    assert.deepEqual(await w.q(`SELECT "id","status","statusReason","nextAt" FROM "CoworkerSchedule" ORDER BY "id"`), [
      { id: 's1', status: 'paused', statusReason: 'restored', nextAt: null }, { id: 's2', status: 'paused', statusReason: 'results-not-read', nextAt: null },
      { id: 's3', status: 'ended', statusReason: 'restored', nextAt: null }, { id: 'w1', status: 'paused', statusReason: 'restored', nextAt: null }])
    const b = await bells('asha')
    assert.equal(b.length, 1, 'said once, not once for each'); assert.match(b[0]!.body, /repeating jobs/i); assert.match(b[0]!.body, /email/)
    assert.equal((await bells('ravi')).length, 0, 'one whose last turn is over has nothing to turn on')
    assert.deepEqual([await mails.turn(ravi, 'm1', true), await plans.turn(ravi, 's1', true)], [false, false], 'only its own person')
    assert.deepEqual([await mails.turn(asha, 'm1', true), await plans.turn(asha, 's1', true), await plans.turn(asha, 'w1', true)], [true, true, true])
    const [m, s] = [await one('CoworkerMailStart', 'm1'), await one('CoworkerSchedule', 's1')]
    assert.deepEqual([m!.status, m!.statusReason, (m!.since as Date).getTime()], ['on', null, w.now()])
    assert.deepEqual([s!.status, s!.statusReason], ['on', null]); assert.ok((s!.nextAt as Date).getTime() > w.now())
    await later(2)
    assert.equal((await bells('asha')).length, 1)
  })

  test('a removed recipe goes again; a connected tool stays off until an admin turns it on', async () => {
    const recipe = (id: string) => w.put('CoworkerRecipe', { id, organizationId: 'firm-a', userId: 'asha', jobId: 'j', site: 'portal.example', name: id, steps: [], inputs: [], status: 'kept', keptAt: w.at(1), ranAt: null, missedAt: null })
    await recipe('r1'); await recipe('r2')
    const tool = (id: string, over: Record<string, unknown> = {}) => w.put('CoworkerPlugin', { id, organizationId: 'firm-a', kind: 'service', status: 'on', statusReason: null, name: id, address: 'https://shop.example/api', secret: 'v1:x', createdBy: 'boss', actions: [], older: [], notes: [], settings: {}, onWhenGood: false, ...over })
    await tool('p1'); await tool('p2', { status: 'off', onWhenGood: true }); await tool('p3', { status: 'review' })
    const plugins = new Plugins({ db: w.db, now: w.now })
    await restored(async () => { await w.q(`DELETE FROM "CoworkerRecipe" WHERE "id" = 'r1'`); must(await plugins.turn(boss, 'p1', false)) })
    assert.deepEqual(await w.q(`SELECT "id" FROM "CoworkerRecipe"`), [{ id: 'r2' }])
    assert.deepEqual(await w.q(`SELECT "id","status","onWhenGood" FROM "CoworkerPlugin" ORDER BY "id"`), [{ id: 'p1', status: 'off', onWhenGood: false }, { id: 'p2', status: 'off', onWhenGood: false }, { id: 'p3', status: 'review', onWhenGood: false }])
    const [b] = await bells('boss')
    assert.match(b!.body, /connected tools are off/i)
    assert.equal(why(await plugins.turn(asha, 'p1', true)), 'not-allowed')
    must(await plugins.turn(boss, 'p1', true))
    const p = await one('CoworkerPlugin', 'p1')
    assert.deepEqual([p!.status, p!.statusReason], ['on', null])
  })

  test('rules and rights may be older: the admins hear it, and so does everybody with rules of their own', async () => {
    const own = (id: string, user: string, endedAt: Date | null) => w.put('CoworkerOwnRule', { id, organizationId: 'firm-a', userId: user, thing: `t-${id}`, acts: ['mail.send'], placeKind: null, place: null, endedAt })
    await own('o1', 'asha', null); await own('o2', 'asha', null); await own('o3', 'ravi', w.at(1))
    await restored()
    const b = await bells('asha')
    assert.equal(b.length, 1); assert.match(b[0]!.body, /own rules/)
    assert.equal((await bells('ravi')).length, 0)
    const [a] = await bells('boss')
    assert.match(a!.body, /rights/i); assert.match(a!.body, /senior/i); assert.match(a!.body, /connected tools are off|own rules/i)
    assert.equal(await w.count('CoworkerOwnRule', 'firm-a', '"endedAt" IS NULL'), 2)
  })
})
