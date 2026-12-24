// Stop everything (S14): one switch for the firm, a coworker, a tool, a model or a person. The real gate and the real model
// door obey it, open work ends, nothing starts by itself, and only an admin's device check for exactly this switch lifts it.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { z } from 'zod'

import { wakeDue } from '../../../lib/coworkers/again'
import { Approvals } from '../../../lib/coworkers/approvals'
import { boardRound } from '../../../lib/coworkers/board-round'
import { Gate } from '../../../lib/coworkers/gate'
import { bookRound } from '../../../lib/coworkers/library-learn'
import type { Eyes } from '../../../lib/coworkers/look-at'
import { offFor } from '../../../lib/coworkers/mail-look'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import type { Person } from '../../../lib/coworkers/passkeys'
import { Schedules } from '../../../lib/coworkers/schedules'
import { shownSwitch, stopAllMine, switchesFor, switchesOf, targetsFor, turnOff, turnOn, type SwitchScope } from '../../../lib/coworkers/switches'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { defineAction, ToolRegistry } from '../../../lib/coworkers/tools'
import { Watcher } from '../../../lib/coworkers/watcher'
import { Watches } from '../../../lib/coworkers/watches'
import { adminWorld, asha, boss, must, omar, ravi, why, zoya, type AdminWorld } from './admin-world'
import { fakeVerify, keys, oddResult, skip } from './harness'

describe('switches', { skip }, () => {
  let w: AdminWorld
  let approvals: Approvals
  let gate: Gate
  let door: ModelDoor
  let did = 0
  before(async () => {
    w = await adminWorld()
    approvals = new Approvals({ db: w.db, now: w.now, verifyAssertion: fakeVerify })
    const look = (id: string) => ({ id, name: id, actions: { look: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'look', run: async () => { did += 1; return { result: { ok: true }, label: 'public', outsideText: false } } }) } })
    gate = new Gate({ oddResult, db: w.db, tools: new ToolRegistry([look('web'), look('mail')]), keys, now: w.now, mayUse: () => true, stillHere: async () => true })
    door = new ModelDoor({ db: w.db, keys, now: w.now, call: async () => ({ text: 'Hello', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }) })
  })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.clear(); did = 0 })

  const working = (who: Person, over = {}): Promise<string> => w.job(who, 0, { status: 'working', answer: null, maxSteps: 50, deadlineAt: w.at(-1), leaseUntil: w.at(-1), ...over })
  const ticketOf = async (who: Person, jobId: string, audience: 'gate' | 'model-door') => { const [j] = await w.q<{ coworkerId: string; runs: number }>(`SELECT "coworkerId","runs" FROM "CoworkerJob" WHERE "id" = $1`, jobId); return issueTicket({ ...who, projectId: null, jobId, coworkerId: j!.coworkerId, run: j!.runs }, audience, keys, w.now()) }
  /** What a job of this person gets from the gate and from the model door now. */
  const goes = async (who: Person, o: { coworkerId?: string; tool?: string } = {}): Promise<[string, string]> => {
    const id = await working(who, o.coworkerId ? { coworkerId: o.coworkerId } : {})
    const g = await gate.request({ ticket: await ticketOf(who, id, 'gate'), tool: o.tool ?? 'web', action: 'look', args: {}, requestKey: 'k1' })
    const d = await door.ask(await ticketOf(who, id, 'model-door'), 'k1', { messages: [{ role: 'user', text: 'hi' }], maxOutput: 100 })
    await w.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, id)
    return [g.status === 'refused' ? (g as { why: string }).why : g.status, d.ok ? 'ok' : (d as { why: string }).why]
  }
  const check = async (who: Person, shown: { id: string; hash: string }) => { const s = await approvals.beginStepUp(who.orgId, who.userId, [shown]); return { stepUpId: s.stepUpId, assertion: `signed:${who.userId}:${s.challenge}` } }
  const off = (scope: SwitchScope, target: string, who = boss) => turnOff(w.db, who, scope, target, new Date(w.now()))
  const lift = async (who = boss): Promise<void> => { for (const s of await w.db.tx((q) => switchesOf(q, who.orgId))) must(await turnOn(w.db, approvals, who, { ...s, check: await check(who, shownSwitch(s)) }, new Date(w.now()))) }

  test('without a switch both doors are open, so the refusals below come from the switch', async () => {
    assert.deepEqual([await goes(asha), await goes(asha, { tool: 'mail' }), await goes(ravi, { coworkerId: 'w05' }), await goes(zoya)], Array(4).fill(['done', 'ok']))
  })

  test('each of the five kinds stops what it names, at the gate and at the model door, and nothing else', async () => {
    const no = ['switched-off', 'switched-off']; const yes = ['done', 'ok']
    const all = async () => [await goes(asha), await goes(asha, { tool: 'mail' }), await goes(asha, { coworkerId: 'w05' }), await goes(ravi), await goes(zoya)]
    const kinds: Array<[SwitchScope, string, unknown[]]> = [
      ['all', 'all', [no, no, no, no, yes]], ['coworker', 'w03', [no, no, yes, no, yes]], ['tool', 'web', [['switched-off', 'ok'], yes, ['switched-off', 'ok'], ['switched-off', 'ok'], yes]],
      ['tool', 'model:qwen', [['done', 'switched-off'], ['done', 'switched-off'], ['done', 'switched-off'], ['done', 'switched-off'], yes]], ['person', 'asha', [no, no, no, yes, yes]],
    ]
    for (const [scope, target, want] of kinds) {
      must(await off(scope, target))
      assert.deepEqual(await all(), want, `${scope} ${target}`)
      await lift()
      assert.deepEqual(await all(), Array(5).fill(yes), `after ${scope} ${target} was lifted`)
    }
    assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" IN ('switched-off','switched-on')`)).length, 10)
  })

  test('open work ends with a word why, a helper gives its work back, and other people and firms go on', async () => {
    const statusOf = async (id: string) => (await w.q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.status
    const [mine, his, hers] = [await working(asha), await working(ravi), await working(zoya)]
    assert.deepEqual(must(await off('person', 'asha')).stopped, 1)
    assert.deepEqual([await statusOf(mine), await statusOf(his), await statusOf(hers)], ['stopped', 'working', 'working'])
    assert.match((await w.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1`, mine))[0]!.text, /An admin stopped your coworkers/)
    const lead = await w.job(ravi, 0, { status: 'waiting', statusReason: 'waiting-for-helper', coworkerId: 'w01', answer: null })
    const helper = await working(ravi, { parentJobId: lead, coworkerId: 'w05' })
    assert.equal(must(await off('coworker', 'w05')).stopped, 1)
    assert.deepEqual([await statusOf(helper), await statusOf(lead), await statusOf(his)], ['stopped', 'queued', 'working'], 'the asking job goes on without the helper')
    assert.equal(must(await off('all', 'all')).stopped, 2)
    assert.deepEqual([await statusOf(his), await statusOf(lead), await statusOf(hers)], ['stopped', 'stopped', 'working'])
    // Pressed again: nothing new, no second line.
    const lines = await w.count('CoworkerRecord', 'firm-a')
    assert.equal(must(await off('all', 'all')).stopped, 0)
    assert.equal(await w.count('CoworkerRecord', 'firm-a'), lines)
  })

  test('a repeating job of someone who is switched off does not start, and says so; the next time after it does', async () => {
    const s = new Schedules({ db: w.db, now: w.now })
    const id = must(await s.create(asha, { kind: 'job', goal: 'Look at the tenders', coworkerId: 'w03', modelId: 'qwen', projectId: null, needsComputer: false, rule: { every: 'day', time: '09:00' } })).id
    const jobs = () => w.count('CoworkerJob', 'firm-a')
    must(await off('person', 'asha'))
    w.clock.ms += 86_400_000
    await s.startDue()
    assert.equal(await jobs(), 0)
    assert.ok((await w.q<{ nextAt: Date }>(`SELECT "nextAt" FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!.nextAt.getTime() > w.now(), 'it is not tried again and again')
    await lift()
    w.clock.ms += 86_400_000
    await s.startDue()
    assert.equal(await jobs(), 1)
  })

  test('for someone who is switched off no mailbox and no page is looked at, and a colleague’s watch goes on', async () => {
    const looked: string[] = []
    const eyes = { mail: async (who: Person) => { looked.push(who.userId); return [] } } as unknown as Eyes
    const watcher = new Watcher({ db: w.db, now: w.now, eyes, onError: (_part, e) => { throw e } })
    const watches = new Watches({ db: w.db, now: w.now })
    for (const who of [asha, ravi]) must(await watches.create(who, { watch: { what: 'mail', from: 'tenders@city.example', then: 'tell' }, state: null, task: '', rule: { every: 'hours', hours: 1 }, coworkerId: 'w03', modelId: 'qwen', projectId: null }))
    must(await off('person', 'asha'))
    // Jobs from emails and answers by email ask the same.
    await w.db.tx(async (q) => { assert.equal((await offFor(q, asha))('mailwatch'), 'switched-off'); assert.equal((await offFor(q, ravi))('mailwatch'), null); assert.equal((await offFor(q, omar))('mailwatch'), null) })
    w.clock.ms += 3_700_000
    await watcher.lookDue()
    assert.deepEqual(looked, ['ravi'])
    assert.deepEqual(await w.q(`SELECT "userId","statusReason" FROM "CoworkerSchedule" ORDER BY "userId"`), [{ userId: 'asha', statusReason: 'switched-off' }, { userId: 'ravi', statusReason: null }])
    await lift()
    w.clock.ms += 3_700_000
    await watcher.lookDue()
    assert.deepEqual(looked.sort(), ['asha', 'ravi', 'ravi'])
  })

  test('a board, a talk to look at again and a document that is read wait while their person is switched off, and go on afterwards', async () => {
    const here = async (): Promise<boolean> => true
    const now = (): Date => new Date(w.now())
    const mine = { organizationId: 'firm-a', userId: 'asha' }
    const open = await w.job(asha, 1)
    await w.put('CoworkerBoard', { ...mine, id: 'b1', goal: 'Bid for the school', doneWhen: null, projectId: null, state: 'on', fromJobId: null, createdAt: w.at(1), endedAt: null })
    await w.q(`INSERT INTO "CoworkerBoardCard" ("boardId","no","place","title","task") VALUES ('b1',1,1,'Read it','Read the papers')`)
    await w.put('CoworkerAgain', { ...mine, id: 'g1', jobId: open, why: 'Is there an answer?', at: w.at(0), status: 'open', createdAt: w.at(1) })
    await w.put('CoworkerBook', { ...mine, id: 'k1', scope: 'me', name: 'Rules', useWhen: 'Building', fileName: 'rules.pdf', fileId: null, pages: 2, state: 'reading', why: null, coworkerId: 'w03', modelId: 'qwen', jobId: null, takenAt: null, waitUntil: null, at: w.at(1), usedFrom: null })
    await w.q(`INSERT INTO "CoworkerBookPart" ("bookId","no","chapter","piece","pieces","from","to","text") VALUES ('k1',1,'One',1,1,1,2,'The wall is 20 cm thick.')`)
    const round = async (): Promise<number> => { await boardRound(w.db, now(), here); await wakeDue(w.db, now(), here); await bookRound(w.db, async () => ({ ok: false, why: 'no-such-file' }), here, now()); return w.count('CoworkerJob', 'firm-a', `"status" = 'queued'`) }
    must(await off('person', 'asha'))
    assert.equal(await round(), 0)
    assert.deepEqual([await w.q(`SELECT "state" FROM "CoworkerBoardCard"`), await w.q(`SELECT "status" FROM "CoworkerAgain"`), await w.q(`SELECT "state" FROM "CoworkerBook"`)], [[{ state: 'todo' }], [{ status: 'open' }], [{ state: 'reading' }]], 'nothing of it is lost')
    await lift()
    must(await off('coworker', 'w03'))
    w.clock.ms += 3_600_000
    assert.equal(await round(), 0)
    await lift()
    w.clock.ms += 3_600_000
    assert.equal(await round(), 3)
  })

  test('only an admin of this firm stops or lifts, and lifting needs the check for exactly this switch', async () => {
    for (const who of [asha, omar]) assert.equal(why(await off('all', 'all', who)), 'not-allowed')
    for (const [scope, target] of [['person', 'zoya'], ['coworker', 'nobody'], ['tool', 'nothing'], ['tool', 'model:none'], ['all', 'x']] as const) assert.equal(why(await off(scope, target)), 'not-found', `${scope} ${target}`)
    must(await off('person', 'asha')); must(await off('tool', 'mail'))
    const list = await w.db.tx((q) => switchesOf(q, 'firm-a'))
    assert.deepEqual(list.map((s) => [s.name, s.by, s.ours]).sort(), [['Asha', 'Boss', true], ['Email', 'Boss', true]])
    const seenBy = async (who: Person): Promise<string[]> => (await w.db.tx((q) => switchesFor(q, who))).map((s) => s.name).sort()
    assert.deepEqual([await seenBy(boss), await seenBy(asha), await seenBy(ravi), await seenBy(zoya)], [['Asha', 'Email'], ['Asha', 'Email'], ['Email'], []], 'that Asha was stopped is not for Ravi')
    const [person, tool] = [list.find((s) => s.scope === 'person')!, list.find((s) => s.scope === 'tool')!]
    const on = (who: Person, s: typeof person, c?: { stepUpId: string; assertion: unknown }) => turnOn(w.db, approvals, who, { scope: s.scope, target: s.target, hash: s.hash, check: c }, new Date(w.now()))
    assert.equal(why(await on(boss, person)), 'check-failed')
    assert.equal(why(await on(boss, person, await check(boss, shownSwitch(tool)))), 'check-failed', 'a check for another switch')
    assert.equal(why(await on(boss, person, await check(ravi, shownSwitch(person)))), 'check-failed', 'a check of somebody else')
    assert.equal(why(await on(asha, person, await check(asha, shownSwitch(person)))), 'not-allowed')
    assert.equal(why(await on(zoya, person, await check(zoya, shownSwitch(person)))), 'not-found', 'another firm')
    assert.equal(why(await on(boss, { ...person, hash: 'old' }, await check(boss, { ...shownSwitch(person), hash: 'old' }))), 'content-changed')
    assert.equal((await w.db.tx((q) => switchesOf(q, 'firm-a'))).length, 2, 'none of these lifted anything')
    // RIG's own switch is seen by all and lifted by no firm.
    await w.put('CoworkerSwitch', { organizationId: '*', scope: 'tool', target: 'web', offBy: 'rig' })
    const rigs = (await w.db.tx((q) => switchesOf(q, 'firm-b'))).find((s) => s.target === 'web')!
    assert.deepEqual([rigs.by, rigs.ours, why(await on(zoya, rigs, await check(zoya, shownSwitch(rigs))))], ['RIG', false, 'not-found'])
  })

  test('what can be picked is only of this firm; "stop all my jobs" ends only one’s own', async () => {
    const t = await w.db.tx((q) => targetsFor(q, 'firm-a'))
    assert.deepEqual(t.people.map((p) => p.id), ['asha', 'boss', 'meera', 'ravi'])
    assert.deepEqual(t.models, [{ id: 'model:qwen', name: 'Qwen' }])
    const [a, b, c] = [await working(asha), await working(ravi), await working(zoya)]
    assert.equal(await stopAllMine(w.db, asha, new Date(w.now())), 1)
    assert.deepEqual((await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "status" = 'working' ORDER BY 1`)).map((x) => x.id), [b, c].sort())
    assert.ok(a)
  })
})
