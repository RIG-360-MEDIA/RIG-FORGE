// More of the page, on a real Postgres: taking a message back, side questions, a stopped job, how a job stands, the big
// stop, notices, what was remembered. Each with another person, another firm, an old card, and twice at once.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, beforeEach, test } from 'node:test'

import { askAside, asidesOf } from '../../../lib/coworkers/aside'
import { answerAside, ASIDE_RULES } from '../../../lib/coworkers/aside-answer'
import { say } from '../../../lib/coworkers/chat'
import { Desk, type JobView } from '../../../lib/coworkers/desk'
import { learnedIn, unlearn } from '../../../lib/coworkers/learned'
import { ModelDoor, ModelFault } from '../../../lib/coworkers/model-door'
import { setNotices } from '../../../lib/coworkers/notices'
import { recordOf } from '../../../lib/coworkers/record-view'
import { bell } from '../../../lib/coworkers/notify'
import { planTool } from '../../../lib/coworkers/plan'
import { STOPPED_BY_PERSON } from '../../../lib/coworkers/stop'
import { shownSwitch, stopAllMine, switchesOf, turnOff, turnOn } from '../../../lib/coworkers/switches'
import { putAway, takeBack } from '../../../lib/coworkers/take-back'
import { personTool } from '../../../lib/coworkers/tools-person'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [ASHA, RAVI, BOSS, ZOYA, OMAR] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya'), P('firm-b', 'omar')]
const STRANGERS = [RAVI, BOSS, ZOYA, P('firm-b', 'asha')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
  for (const [w, role] of [[ASHA, 'EMPLOYEE'], [RAVI, 'EMPLOYEE'], [BOSS, 'ADMIN'], [ZOYA, 'EMPLOYEE'], [OMAR, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$1,$1 || '@forge.test','x',$3::"Role",now())`, w.userId, w.orgId, role)
})
beforeEach(async () => { if (!skip) { await t.q(`DELETE FROM "CoworkerSwitch"`); await t.q(`DELETE FROM "Notification"`); await t.q(`DELETE FROM "CoworkerPerson"`) } })
after(async () => { if (!skip) await t.close() })

const worlds: Array<Awaited<ReturnType<typeof makeWorld>>> = []
const world = async (script: Script, o: WorldOptions = {}) => { const w = await makeWorld(t, script, { more: () => [planTool(t.db), personTool()], ...o }); worlds.push(w); return w }
// A fault inside a run is tried again, so it would only show as a slow job.
afterEach(() => { for (const w of worlds.splice(0)) assert.deepEqual(w.faults, []) })
type W = Awaited<ReturnType<typeof world>>
const at = (w: W): Date => new Date(w.s.clock.ms)
const desk = (w: W): Desk => new Desk({ db: t.db, now: () => w.s.clock.ms })
const seen = async (w: W, id: string, who = ASHA): Promise<JobView> => { const j = await desk(w).job(who, id); assert.ok(j); return j }
const texts = (v: JobView, role: string) => v.messages.filter((m) => m.role === role).map((m) => m.text)

test('a message nobody has read can be taken back, once, by its writer only; the helpers never see it either', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'w03' && h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look' }]] : h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : `end ${h.all}`))
  const j = await w.job('do it')
  await w.drain()
  w.s.clock.ms += 1000
  assert.equal((await say(t.db, ASHA, j.jobId, 'use the blue one', at(w))).ok, true)
  const [m] = (await seen(w, j.jobId)).messages.filter((x) => x.role === 'person')
  assert.equal(m!.canTakeBack, true)
  for (const who of STRANGERS) assert.deepEqual(await takeBack(t.db, who, j.jobId, m!.id, at(w)), { ok: false, why: 'no-such-job' })
  assert.deepEqual(await takeBack(t.db, ASHA, j.jobId, 'nothing', at(w)), { ok: false, why: 'no-such-job' })
  const both = await Promise.all([takeBack(t.db, ASHA, j.jobId, m!.id, at(w)), takeBack(t.db, ASHA, j.jobId, m!.id, at(w))])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], 'twice at once: once')
  assert.deepEqual(both.find((r) => r.ok), { ok: true, text: 'use the blue one' })
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE strpos("text", 'blue') > 0`)).length, 0, 'no copy is left with a helper')
  await w.sayYes(); await w.drain()
  assert.ok(w.heard.every((h) => !h.all.includes('blue')), 'no coworker ever heard it')
  // Read once: too late.
  assert.equal((await say(t.db, ASHA, j.jobId, 'and the red one', at(w))).ok, true)
  const late = (await seen(w, j.jobId)).messages.findLast((x) => x.role === 'person')!
  await w.drain()
  assert.equal((await seen(w, j.jobId)).messages.find((x) => x.id === late.id)!.canTakeBack, false)
  assert.deepEqual(await takeBack(t.db, ASHA, j.jobId, late.id, at(w)), { ok: false, why: 'already-read' })
})

test('a message only a helper has read so far stays as well', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'w03' && h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look' }]] : h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  w.s.clock.ms += 1000
  assert.equal((await say(t.db, ASHA, j.jobId, 'use the green one', at(w))).ok, true)
  assert.equal((await t.q(`UPDATE "CoworkerMessage" SET "turn" = 1 WHERE "jobId" <> $1 AND strpos("text", 'green') > 0 RETURNING "id"`, j.jobId)).length, 1)
  const [m] = (await seen(w, j.jobId)).messages.filter((x) => x.role === 'person')
  assert.deepEqual(await takeBack(t.db, ASHA, j.jobId, m!.id, at(w)), { ok: false, why: 'already-read' })
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE strpos("text", 'green') > 0`)).length, 2, 'both copies are still there')
})

test('a message that already changed something stays: it answered a question', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which?' }] }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  w.s.clock.ms += 1000
  assert.equal((await say(t.db, ASHA, j.jobId, 'the north one', at(w))).ok, true)
  const m = (await seen(w, j.jobId)).messages.findLast((x) => x.role === 'person' && x.text === 'the north one')!
  assert.deepEqual(await takeBack(t.db, ASHA, j.jobId, m.id, at(w)), { ok: false, why: 'already-read' })
})

test('a side question: answered apart, and the job asks its model letter for letter the same as without one', { skip }, async () => {
  const script: Script = (h) => (h.coworker === 'aside' ? 'EMD is a deposit you pay with the bid.' : h.turn === 1 ? [['odd.look', {}]] : h.turn === 2 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end')
  const run = async (ask: boolean): Promise<string[]> => {
    const w = await world(script)
    const j = await w.job('fill in the tender, c@example.com')
    await w.drain()
    if (ask) {
      const r = await askAside(t.db, ASHA, j.jobId, 'What does EMD mean?', null, at(w))
      assert.ok(r.ok)
      assert.deepEqual((await seen(w, j.jobId)).asides.map((a) => [a.question, a.answer, a.state]), [['What does EMD mean?', null, 'waiting']])
      assert.equal(await answerAside({ db: t.db, door: w.door, keys, now: () => w.s.clock.ms }), true)
      assert.equal(await answerAside({ db: t.db, door: w.door, keys, now: () => w.s.clock.ms }), false, 'once')
      const v = await seen(w, j.jobId)
      assert.deepEqual(v.asides.map((a) => [a.answer, a.state, a.byCode]), [['EMD is a deposit you pay with the bid.', 'done', false]])
      assert.deepEqual([v.waiting.length, v.messages.filter((m) => m.role === 'person').length], [1, 0], 'the card still waits, and it is no message')
      for (const who of STRANGERS) assert.deepEqual([await t.db.tx((q) => asidesOf(q, who, j.jobId)), (await askAside(t.db, who, j.jobId, 'x?')).ok], [[], false])
    }
    await w.sayYes(); await w.drain()
    assert.equal((await w.row(j.jobId)).status, 'done')
    return w.heard.filter((h) => h.coworker !== 'aside').map((h) => JSON.stringify([h.brief, h.all, h.last, h.turn]))
  }
  assert.deepEqual(await run(true), await run(false))
})

test('side questions: one at a time, only while the job is open, not when stopped by an admin, and a planted order stays text', { skip }, async () => {
  let told = ''
  const w = await world((h) => (h.coworker === 'aside' ? 'ok' : h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  const door = { ask: async (...a: Parameters<ModelDoor['ask']>) => { told = JSON.stringify(a[2]); return w.door.ask(...a) } }
  const j = await w.job('do it')
  await w.drain()
  const both = await Promise.all([askAside(t.db, ASHA, j.jobId, 'one?', null, at(w)), askAside(t.db, ASHA, j.jobId, 'two?', null, at(w))])
  assert.deepEqual(both.map((r) => (r.ok ? 'ok' : r.why)).sort(), ['ok', 'one-at-a-time'])
  assert.equal((await askAside(t.db, ASHA, j.jobId, 'How far?', 'just begun', at(w))).ok, true, 'one that code answers needs no turn')
  await answerAside({ db: t.db, door, keys, now: () => w.s.clock.ms })
  assert.ok(told.includes(JSON.stringify(ASIDE_RULES).slice(1, -1)))
  assert.ok(!JSON.parse(told).tools?.length, 'no tools')
  await turnOff(t.db, BOSS, 'tool', 'mail', at(w))
  assert.equal((await askAside(t.db, ASHA, j.jobId, 'three?', null, at(w))).ok, true, 'a tool that is off does not matter here')
  await t.q(`DELETE FROM "CoworkerAside"`)
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','coworker','w03','boss',now())`)
  assert.deepEqual(await askAside(t.db, ASHA, j.jobId, 'four?', null, at(w)), { ok: false, why: 'switched-off' })
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, j.jobId)
  assert.deepEqual(await askAside(t.db, ASHA, j.jobId, 'five?', null, at(w)), { ok: false, why: 'not-running' })
  for (const bad of ['', '   ', 'x'.repeat(2001)]) assert.equal((await askAside(t.db, ASHA, j.jobId, bad)).ok, false)
})

test('a side question when the model is away waits, then gives up in words; the door opens for a stored question only', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  const away = new ModelDoor({ db: t.db, keys, now: () => w.s.clock.ms, call: async () => { throw new ModelFault('away', 'no') } })
  const answer = () => answerAside({ db: t.db, door: away, keys, now: () => w.s.clock.ms })
  await askAside(t.db, ASHA, j.jobId, 'What is it?', null, at(w))
  assert.equal(await answer(), true)
  assert.equal(await answer(), false, 'not again at once')
  assert.equal((await seen(w, j.jobId)).asides[0]!.state, 'waiting')
  w.s.clock.ms += 11 * 60_000
  assert.equal(await answer(), true)
  assert.deepEqual((await seen(w, j.jobId)).asides.map((a) => [a.state, a.answer]), [['failed', 'The model did not answer. Ask again later.']])
  const { issueTicket } = await import('../../../lib/coworkers/ticket')
  const ticket = issueTicket(j, 'model-door', keys, w.s.clock.ms)
  const ask = { messages: [{ role: 'user' as const, text: 'x' }], maxOutput: 100 }
  const calls = w.calls()
  for (const key of ['t9', 'aside:made-up', `aside:${(await seen(w, j.jobId)).asides[0]!.id}`]) assert.deepEqual([key, (await w.door.ask(ticket, key, ask) as { why?: string }).why], [key, 'job-not-active'], 'a waiting job, and no open question')
  assert.equal(w.calls(), calls, 'no model heard anything')
})

test('a job that stopped shows why, until the person puts the card away; it comes back when it stops again', { skip }, async () => {
  const w = await world(() => [['mail.send', { to: 'c@example.com', text: 'x' }]])
  const j = await w.job('do it')
  await w.drain()
  assert.equal((await seen(w, j.jobId)).ended, null)
  assert.equal(await w.main.stop('firm-a', 'asha', j.jobId), true)
  assert.deepEqual((await seen(w, j.jobId)).ended, { why: STOPPED_BY_PERSON, byPerson: true })
  for (const who of STRANGERS) assert.equal(await putAway(t.db, who, j.jobId, at(w)), false)
  w.s.clock.ms += 10
  assert.equal(await putAway(t.db, ASHA, j.jobId, at(w)), true)
  assert.equal((await seen(w, j.jobId)).ended, null)
  w.s.clock.ms += 10
  await say(t.db, ASHA, j.jobId, 'Keep going from where you stopped.', at(w))
  assert.equal(await putAway(t.db, ASHA, j.jobId, at(w)), false, 'not while it runs')
  await w.drain()
  w.s.clock.ms += 10
  await w.main.stop('firm-a', 'asha', j.jobId)
  assert.equal((await seen(w, j.jobId)).ended?.byPerson, true)
})

test('list, count and bell agree for each kind of card and each end', { skip }, async () => {
  const cases: Array<[string, Script, string, string, string]> = [
    ['question', (h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which site?', choices: ['North', { choice: 'South', means: 'two weeks later', best: true }] }] }]] : 'end'), 'you', 'Which site?', 'has a question for you'],
    ['help', (h) => (h.turn === 1 ? [['person.help', { what: 'Sign in at the bank' }]] : 'end'), 'you', 'Sign in at the bank', 'needs you for something'],
    ['yes', (h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'), 'you', 'Needs your OK: Send an email', 'needs your OK'],
    ['done', () => 'All is in. The total is 4 lakh.', 'done', 'The total is 4 lakh.', 'finished'],
    ['partly', () => 'The total is 4 lakh.\n\nNot done:\n- the letter', 'partly', 'Partly done. The total is 4 lakh.', 'finished a part of it'],
  ]
  for (const [name, script, stand, line, title] of cases) {
    const w = await world(script)
    const j = await w.job('do it')
    await t.q(`UPDATE "CoworkerJob" SET "createdAt" = "createdAt" - interval '1 hour' WHERE "id" = $1`, j.jobId)
    await w.drain()
    const [l] = await desk(w).jobs(ASHA)
    const v = await seen(w, j.jobId)
    assert.deepEqual([l!.stand, l!.line, v.stand, v.line], [stand, line, stand, line], name)
    assert.equal((await desk(w).waiting(ASHA)).length > 0, stand === 'you', name)
    const [row] = await t.q<Parameters<typeof bell>[1]>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
    await t.q(`DELETE FROM "Notification"`)
    await t.db.tx((q) => bell(q, row!, stand === 'you' ? 'needs-a-yes' : 'done', at(w)))
    assert.deepEqual((await t.q<{ title: string }>(`SELECT "title" FROM "Notification"`)).map((n) => n.title), [`Research ${title}`], name)
  }
})

test('a choice may carry what follows from it; the answer is the choice itself, and unknown fields are refused', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which site?', choices: [{ choice: 'North', means: 'ready in May' }, { choice: 'South', means: 'two weeks later', best: true }] }] }]] : `They said ${h.last}`))
  const j = await w.job('do it')
  await w.drain()
  const [c] = (await seen(w, j.jobId)).waiting
  assert.equal((await w.approvals.answer('firm-a', 'asha', c!.id, ['South'], c!.hash)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', c!.id); await w.drain()
  assert.match(texts(await seen(w, j.jobId), 'coworker').at(-1)!, /South/)
  assert.ok(texts(await seen(w, j.jobId), 'person').includes('South'))
})

test('"I did it myself": the coworker never does it, knows it is done, and the record says who did it', { skip }, async () => {
  const heard: string[] = []
  const w = await world((h) => { heard.push(h.last); return h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end' })
  const j = await w.job('do it')
  await w.drain()
  const [c] = (await seen(w, j.jobId)).waiting
  for (const who of STRANGERS) assert.equal((await w.approvals.reject(who.orgId, who.userId, c!.id, undefined, true, c!.hash)).ok, false)
  assert.deepEqual(await w.approvals.reject('firm-a', 'asha', c!.id, undefined, true, 'old'), { ok: false, why: 'content-changed' })
  const both = await Promise.all([1, 2].map(() => w.approvals.reject('firm-a', 'asha', c!.id, 'by phone', true, c!.hash)))
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
  assert.equal((await w.s.yes('firm-a', 'asha', [c!.id])).ok, false, 'no yes any more')
  await w.main.wakeAfterAnswer('firm-a', c!.id); await w.drain()
  const v = await seen(w, j.jobId)
  assert.ok(heard.some((h) => /did this themselves\. Do not do it again.*"by phone"/.test(h)), 'the coworker hears it, with the words')
  assert.deepEqual([v.steps[0]!.status, v.steps[0]!.reason], ['rejected', 'done-by-person'])
  assert.equal(w.s.world.effects.length, 0, 'nothing was sent')
  const { lines } = await recordOf(t.db, ASHA, { firm: false })
  assert.deepEqual(lines.filter((l) => l.goal === 'do it').map((l) => [l.outcome, l.why]), [['blocked', 'The person did it themselves, so the coworker did not.']])
})

test('the bell rings as often as the person chose, and a senior hears of a card in a colleague’s job without its words', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  const j = await w.job('the secret plan of Asha')
  await t.q(`UPDATE "CoworkerJob" SET "createdAt" = "createdAt" - interval '1 hour' WHERE "id" = $1`, j.jobId)
  await w.drain()
  const [row] = await t.q<Parameters<typeof bell>[1]>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
  const ring = async (what: 'done' | 'failed' | 'needs-a-yes') => { await t.q(`DELETE FROM "Notification"`); await t.db.tx((q) => bell(q, row!, what, at(w))); return (await t.q<{ userId: string }>(`SELECT "userId" FROM "Notification"`)).map((n) => n.userId) }
  assert.deepEqual([await ring('done'), await ring('needs-a-yes')], [['asha'], ['asha']])
  await setNotices(t.db, ASHA, 'needed')
  assert.deepEqual([await ring('done'), await ring('failed'), await ring('needs-a-yes')], [[], ['asha'], ['asha']])
  await setNotices(t.db, ASHA, 'none')
  assert.deepEqual([await ring('done'), await ring('failed'), await ring('needs-a-yes')], [[], [], []])
  await setNotices(t.db, ASHA, 'all')
  await t.q(`UPDATE "CoworkerAction" SET "seniorUserId" = 'boss' WHERE "jobId" = $1`, j.jobId)
  assert.deepEqual(await ring('needs-a-yes'), ['boss'], 'the asker has nothing to do')
  const [n] = await t.q<{ title: string; body: string; linkTo: string }>(`SELECT "title","body","linkTo" FROM "Notification"`)
  assert.doesNotMatch(JSON.stringify(n), /secret/)
  assert.equal(n!.linkTo, `/dashboard/coworkers?needs=${j.jobId}`)
})

test('the big stop: any admin of the firm, everything open ends, nothing new starts; only an admin with a device check lifts it', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  const j = await w.job('do it')
  const other = await w.job('of another firm', { orgId: 'firm-b', userId: 'zoya' })
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  const list = (org = 'firm-a') => t.db.tx((q) => switchesOf(q, org))
  for (const who of [ASHA, OMAR, P('firm-a', 'omar')]) assert.deepEqual(await turnOff(t.db, who, 'all', 'all', at(w)), who === OMAR ? { ok: true, stopped: 1 } : { ok: false, why: 'not-allowed' })
  assert.deepEqual([(await list()).length, (await list('firm-b')).length, (await w.row(j.jobId)).status, (await w.row(other.jobId)).status], [0, 1, 'waiting', 'stopped'], 'another firm’s stop is theirs')
  assert.deepEqual(await turnOff(t.db, BOSS, 'tool', 'rm -rf', at(w)), { ok: false, why: 'not-found' })
  const twice = await Promise.all([turnOff(t.db, BOSS, 'all', 'all', at(w)), turnOff(t.db, BOSS, 'all', 'all', at(w))])
  assert.equal(twice.reduce((n, r) => n + (r.ok ? r.stopped : 0), 0), 1, 'the job ends once')
  assert.equal((await list()).length, 1)
  const v = await seen(w, j.jobId)
  assert.deepEqual([v.stand, v.waiting.length, v.ended?.why, v.ended?.byPerson], ['stopped', 0, 'An admin stopped all coworkers.', false])
  assert.equal((await w.s.yes('firm-a', 'asha', [card!.id])).ok, false, 'the old card is worth nothing')
  assert.deepEqual(await desk(w).start(ASHA, { goal: 'new', coworkerId: 'w03', modelId: 'qwen', projectId: null, files: [] } as unknown as Parameters<Desk['start']>[1]), { ok: false, why: 'switched-off' })
  assert.deepEqual(await say(t.db, ASHA, j.jobId, 'go on', at(w)), { ok: false, why: 'switched-off' })
  // Lifting it.
  const [s] = await list()
  assert.equal(s!.by, 'boss')
  const lift = async (who: typeof BOSS, hash = s!.hash, o: { shown?: string; signedBy?: string; none?: boolean } = {}) => {
    const step = await w.approvals.beginStepUp(who.orgId, who.userId, [{ ...shownSwitch(s!), hash: o.shown ?? hash }])
    return turnOn(t.db, w.approvals, who, { scope: 'all', target: 'all', hash, check: o.none ? undefined : { stepUpId: step.stepUpId, assertion: `signed:${o.signedBy ?? who.userId}:${step.challenge}` } }, at(w))
  }
  for (const who of [ASHA, OMAR]) assert.equal((await lift(who)).ok, false)
  assert.deepEqual(await lift(BOSS, s!.hash, { none: true }), { ok: false, why: 'check-failed' })
  assert.deepEqual(await lift(BOSS, s!.hash, { shown: 'another' }), { ok: false, why: 'check-failed' }, 'a check for something else')
  assert.deepEqual(await lift(BOSS, s!.hash, { signedBy: 'asha' }), { ok: false, why: 'check-failed' })
  assert.deepEqual(await lift(BOSS, 'old'), { ok: false, why: 'content-changed' })
  assert.equal((await list()).length, 1)
  const step = await w.approvals.beginStepUp('firm-a', 'boss', [shownSwitch(s!)])
  const check = { stepUpId: step.stepUpId, assertion: `signed:boss:${step.challenge}` }
  const once = await Promise.all([1, 2].map(() => turnOn(t.db, w.approvals, BOSS, { scope: 'all', target: 'all', hash: s!.hash, check }, at(w))))
  assert.deepEqual(once.map((r) => r.ok).sort(), [false, true])
  assert.equal((await list()).length, 0)
  assert.equal((await say(t.db, ASHA, j.jobId, 'go on', at(w))).ok, true)
  assert.deepEqual((await t.q<{ event: string }>(`SELECT "event" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" LIKE 'switched%' ORDER BY "seq"`)).map((r) => r.event).slice(-2), ['switched-off', 'switched-on'], 'both stand in the record')
})

test('RIG’s own stop is shown to everyone and cannot be lifted by a firm; one coworker can be stopped alone, as a helper too', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'w04' ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look' }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  assert.deepEqual(await turnOff(t.db, BOSS, 'coworker', 'w04', at(w)), { ok: true, stopped: 1 })
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done', 'the coworker that asked goes on without it')
  assert.equal((await desk(w).job(ASHA, j.jobId))!.team[0]!.state, 'stopped')
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('*','all','all','rig',now())`)
  const all = await t.db.tx((q) => switchesOf(q, 'firm-a'))
  assert.deepEqual(all.map((s) => [s.scope, s.name, s.by, s.ours]), [['all', 'All coworkers', 'RIG', false], ['coworker', 'Files', 'boss', true]])
  const step = await w.approvals.beginStepUp('firm-a', 'boss', [shownSwitch(all[0]!)])
  assert.deepEqual(await turnOn(t.db, w.approvals, BOSS, { scope: 'all', target: 'all', hash: all[0]!.hash, check: { stepUpId: step.stepUpId, assertion: `signed:boss:${step.challenge}` } }, at(w)), { ok: false, why: 'not-found' })
})

test('"Stop all my jobs" ends this person’s jobs and nobody else’s', { skip }, async () => {
  const w = await world(() => [['mail.send', { to: 'c@example.com', text: 'x' }]])
  const [a, b, c, d] = [await w.job('one'), await w.job('two'), await w.job('of ravi', { userId: 'ravi' }), await w.job('of firm b', { orgId: 'firm-b', userId: 'asha' })]
  await w.drain()
  assert.equal(await stopAllMine(t.db, ASHA, at(w)), 2)
  assert.equal(await stopAllMine(t.db, ASHA, at(w)), 0)
  assert.deepEqual(await Promise.all([a, b, c, d].map(async (j) => (await w.row(j!.jobId)).status)), ['stopped', 'stopped', 'waiting', 'waiting'])
})

test('what was remembered from this talk: shown to its person, undone once, and an older note comes back', { skip }, async () => {
  const w = await world(() => 'end')
  const j = await w.job('do it'); const other = await w.job('another')
  const write = async (topic: string, text: string, jobId: string | null, replaces?: string) => { const n = randomUUID(); if (replaces) await t.q(`UPDATE "CoworkerNote" SET "status" = 'old' WHERE "id" = $1`, replaces); await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","kind","scope","topic","text","status","jobId","replacesId","createdAt","changedAt") VALUES ($1,'firm-a','asha','fact','me',$2,$3,'kept',$4,$5,$6::timestamptz,$6::timestamptz)`, n, topic, text, jobId, replaces ?? null, at(w).toISOString()); return n }
  const old = await write('Tea', 'before 11', other.jobId)
  const fresh = await write('Tea', 'after 11', j.jobId, old)
  const first = await write('Floor', 'Kota stone', j.jobId)
  const list = (who = ASHA, job = j.jobId) => t.db.tx((q) => learnedIn(q, who, job))
  assert.deepEqual((await list()).map((n) => [n.topic, n.text]).sort(), [['Floor', 'Kota stone'], ['Tea', 'after 11']])
  const back = async (...a: Parameters<typeof unlearn>): Promise<boolean> => (await unlearn(...a)).ok
  for (const who of STRANGERS) assert.deepEqual([await list(who), await back(t.db, who, j.jobId, fresh)], [[], false])
  assert.equal(await back(t.db, ASHA, other.jobId, fresh), false, 'only what this talk made')
  assert.deepEqual((await Promise.all([back(t.db, ASHA, j.jobId, fresh), back(t.db, ASHA, j.jobId, fresh)])).filter(Boolean).length, 1)
  assert.equal(await back(t.db, ASHA, j.jobId, first), true)
  assert.deepEqual(await list(), [])
  assert.deepEqual((await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerNote" WHERE "status" = 'kept' AND "userId" = 'asha'`)).map((n) => n.text), ['before 11'])
})
