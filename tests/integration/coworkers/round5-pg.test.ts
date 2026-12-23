// The fifth round: what the red team of the core found in the gate, the runner, the worker and the model door. Real
// database, real gate; only the model and the outside world are pretended.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import { Gate, type GateAnswer } from '../../../lib/coworkers/gate'
import { cleanSetups } from '../../../lib/coworkers/setup-kept'
import { startJob } from '../../../lib/coworkers/start'
import { issueTicket, type TicketSubject } from '../../../lib/coworkers/ticket'
import { defineAction, ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { Worker } from '../../../lib/coworkers/worker'
import { CAN_CARRY_ON } from '../../../lib/coworkers/words'
import { fakeTools, freshDatabase, keys, setup, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const MAIL = { to: 'ravi@x.example', text: 'The fee is 12 lakh.' }
const rest = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const until = async (ok: () => boolean | Promise<boolean>, what: string): Promise<void> => { for (let i = 0; i < 200; i++) { if (await ok()) return; await rest(25) } throw new Error(`never: ${what}`) }
type Row = Record<string, unknown> & { id: string; status: string; reason: string | null; requestKey: string }
const actions = (job: string) => t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "createdAt", "id"`, job)
const jobRow = async (id: string) => (await t.q<Record<string, unknown> & { status: string; statusReason: string | null; maxSteps: number; steps: number; idleRuns: number; title: string; titleBy: string; shownBy: unknown }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
const ask = (g: Gate, s: Awaited<ReturnType<typeof setup>>, j: TicketSubject, requestKey: string, name: string, args: unknown): Promise<GateAnswer> => {
  const [tool, action] = name.split('.') as [string, string]
  return g.request({ ticket: s.ticket(j), requestKey, tool, action, args })
}

// --- told once ------------------------------------------------------------------------------------------------------

test('a step that was done stays done, also when its tool is gone or reads its details in another way', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  const first = await ask(s.gate, s, j, 't1c0', 'web.search', { words: 'rates' })
  assert.equal(first.status, 'done')
  const again = (defs: ToolDef[]) => ask(new Gate({ db: t.db, tools: new ToolRegistry(defs), keys, now: () => s.clock.ms, stillHere: async () => true }), s, j, 't1c0', 'web.search', { words: 'rates' })
  const web = fakeTools(s.world).find((d) => d.id === 'web')!
  let ran = 0
  const stricter: ToolDef = { ...web, actions: { ...web.actions, search: defineAction({ risk: 'R', args: z.strictObject({ words: z.string(), city: z.string() }), summary: () => 'x', run: async () => { ran += 1; return { result: {}, label: 'public', outsideText: false } } }) } }
  assert.deepEqual(await again([]), first)
  assert.deepEqual(await again([stricter]), first)
  assert.equal(ran, 0)
  assert.equal((await ask(s.gate, s, j, 't2c0', 'mail.send', MAIL)).status, 'waiting')
  const other = await ask(s.gate, s, j, 't2c0', 'mail.send', { ...MAIL, text: 'The fee is 21 lakh.' })
  assert.deepEqual([other.status, (other as { why: string }).why], ['refused', 'request-key-reused'])
})

test('what was refused before it became a step is refused the same way later, also when it would work by then', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  const none = await ask(s.gate, s, j, 't1c0', 'new.look', {})
  assert.equal(none.status, 'refused')
  let ran = 0
  const now: ToolDef = { id: 'new', name: 'New', actions: { look: defineAction({ risk: 'R', args: z.object({}), summary: () => 'look', run: async () => { ran += 1; return { result: {}, label: 'public', outsideText: false } } }) } }
  const g = new Gate({ db: t.db, tools: new ToolRegistry([now]), keys, now: () => s.clock.ms, stillHere: async () => true })
  assert.deepEqual(await ask(g, s, j, 't1c0', 'new.look', {}), none)
  assert.equal(ran, 0)
  assert.equal((await ask(g, s, j, 't2c0', 'new.look', {})).status, 'done')
  // Many at the same moment: nobody blocks anybody.
  const many = await Promise.all(Array.from({ length: 30 }, (_, i) => ask(s.gate, s, j, `t3c${i}`, i % 2 ? 'gone.look' : 'web.search', i % 2 ? {} : { words: `w${i}` })))
  assert.deepEqual([...new Set(many.map((a) => a.status))].sort(), ['done', 'refused'])
})

test('a run that lost the job starts nothing more: no step, and no question to the model', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working', "runs" = 4 WHERE "id" = $1`, j.jobId)
  const at = (run: number, aud: 'gate' | 'model-door') => issueTicket({ ...j, run }, aud, keys, w.s.clock.ms)
  const step = (run: number, requestKey: string) => w.gate.request({ ticket: at(run, 'gate'), requestKey, tool: 'files', action: 'list', args: {} })
  const old = await step(3, 't1c0')
  assert.deepEqual([old.status, (old as { why: string }).why], ['refused', 'job-taken-over'])
  assert.equal((await actions(j.jobId)).length, 0)
  assert.equal((await step(4, 't1c0')).status, 'done', 'and the run that has it is not told the old refusal')
  const think = (run: number) => w.door.ask(at(run, 'model-door'), 't1', { messages: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }], maxOutput: 10 })
  const said = await think(3)
  assert.deepEqual([said.ok, !said.ok && said.why, w.calls()], [false, 'job-taken-over', 0])
  assert.equal((await think(4)).ok, true)
})

// --- cards ----------------------------------------------------------------------------------------------------------

test('a rule made while the card was up: the yes of the wrong person is no yes any more', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  const a = (await ask(s.gate, s, j, 't1c0', 'mail.send', MAIL)) as { actionId: string }
  assert.equal((await s.yes('firm-a', 'asha', [a.actionId])).ok, true)
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","seniorUserId","createdBy") VALUES ('r5','firm-a','senior','mail','send','boss','admin')`)
  try {
    const got = await s.gate.executeApproved('firm-a', a.actionId)
    assert.deepEqual([got.status, (got as { why: string }).why], ['refused', 'rule-changed'])
    assert.deepEqual(s.world.effects, [])
    const b = (await ask(s.gate, s, j, 't2c0', 'mail.send', { ...MAIL, text: 'Second' })) as { actionId: string }
    assert.equal((await s.yes('firm-a', 'boss', [b.actionId])).ok, true)
    assert.equal((await s.gate.executeApproved('firm-a', b.actionId)).status, 'done')
  } finally { await t.q(`DELETE FROM "CoworkerRule" WHERE "id" = 'r5'`) }
})

test('the same mail with other capitals or spaces is the same mail, also after its card ran out', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  await ask(s.gate, s, j, 't1c0', 'mail.send', MAIL)
  s.clock.ms += 25 * 3_600_000
  await s.gate.sweep('firm-a')
  assert.equal((await actions(j.jobId))[0]!.status, 'expired')
  await ask(s.gate, s, j, 't2c0', 'mail.send', { to: 'Ravi@x.example', text: 'the fee is  12 LAKH.' })
  assert.deepEqual((await actions(j.jobId)).map((a) => a.reason), ['expired', 'repeat'])
})

test('something else to the same person: the card says so; to another person it does not', { skip }, async () => {
  const post: ToolDef = { id: 'post', name: 'Post', actions: { send: defineAction({ risk: 'S', args: z.strictObject({ to: z.string(), text: z.string() }), summary: (a) => `Post to ${a.to}`, outgoing: (a) => [{ kind: 'address', value: a.to }, { kind: 'message', value: a.text }], run: async () => ({ result: {}, label: 'work', outsideText: false }) }) } }
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [['post.send', { to: 'ravi@x.example', text: 'one' }], ['post.send', { to: 'RAVI@x.example', text: 'two' }], ['post.send', { to: 'meena@x.example', text: 'one' }]] : 'end'), { more: () => [post] })
  await w.job('write to ravi@x.example and meena@x.example')
  await w.drain()
  const cards = await new Desk({ db: t.db, now: () => w.s.clock.ms }).waiting(asha)
  assert.deepEqual(cards.map((c) => [(c.details as { to: string }).to, c.samePerson, c.repeat]).sort(), [['RAVI@x.example', true, false], ['meena@x.example', false, false], ['ravi@x.example', false, false]])
})

test('a no holds when only the window moved or looks a little different; after a press that was done, a changed window is a new question', { skip }, async () => {
  const app: ToolDef = { id: 'app', name: 'App', actions: { press: defineAction({ risk: 'S', passing: ['window'], passingAfterNo: ['seen'], args: z.strictObject({ window: z.number(), seen: z.string(), button: z.string() }), summary: (a) => `Press ${a.button}`, run: async () => ({ result: {}, label: 'work', outsideText: false }) }) } }
  const press = (window: number, seen: string, button: string): Array<[string, unknown]> => [['app.press', { window, seen, button }]]
  const turns = [press(4, 'a', 'Pay'), press(9, 'b', 'pay'), press(9, 'b', 'Next'), press(9, 'c', 'Next'), press(4, 'c', 'Next')]
  const w = await makeWorld(t, (h) => turns[h.turn - 1] ?? 'end', { more: () => [app] })
  const { jobId } = await w.job()
  await w.drain()
  const [card] = await w.waiting()
  assert.equal((await w.approvals.reject('firm-a', 'asha', card!.id)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  for (let i = 0; i < 3; i++) { await w.drain(); await w.sayYes() }
  assert.deepEqual((await actions(jobId)).map((a) => [a.requestKey, a.status, a.reason]).sort(), [['t1c0', 'rejected', 'rejected'], ['t2c0', 'refused', 'said-no'], ['t3c0', 'done', 'send'], ['t4c0', 'done', 'send'], ['t5c0', 'done', 'repeat']])
})

test('what was asked cannot be changed in the database afterwards', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  await ask(s.gate, s, j, 't1c0', 'mail.send', MAIL)
  for (const set of [`"asked" = 'x'`, `"sameAs" = 'x'`, `"toWhom" = '{x}'`, `"stepsLeft" = 1`]) await assert.rejects(t.q(`UPDATE "CoworkerAction" SET ${set} WHERE "jobId" = $1`, j.jobId), /cannot be changed/, set)
})

// --- long jobs ------------------------------------------------------------------------------------------------------

test('a job is given up after many runs that bring nothing, and never because it is long', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job()
  await t.q(`UPDATE "CoworkerJob" SET "runs" = 5000, "idleRuns" = 59 WHERE "id" = $1`, j.jobId)
  await say(t.db, asha, j.jobId, 'One more thing', new Date(w.s.clock.ms))
  await w.drain()
  assert.equal((await jobRow(j.jobId)).status, 'done', 'a new message is something new')
  const broken = await makeWorld(t, () => 'end', { service: async () => { throw Object.assign(new Error('x'), { code: 'never' }) } })
  const k = await broken.job()
  ;(broken.gate as unknown as { closeInterrupted: () => Promise<void> }).closeInterrupted = async () => { throw new Error('our own fault') }
  let runs = 0
  for (; runs < 100 && (await broken.main.runOne()); runs++) broken.s.clock.ms += 200_000
  const r = await jobRow(k.jobId)
  assert.deepEqual([r.status, runs], ['failed', 60])
  assert.match(r.statusReason!, /restarted too many times/)
})

test('waiting for a model that is away is not counted as such a run', { skip }, async () => {
  let away = true
  const w = await makeWorld(t, () => 'end')
  const door = w.door as unknown as { ask: (...a: unknown[]) => Promise<unknown> }
  const real = door.ask.bind(door)
  for (const why of ['model-away', 'still-running']) {
    away = true
    door.ask = async (...a) => (away ? { ok: false, why, message: 'later' } : real(...a))
    const j = await w.job()
    for (let i = 0; i < 70; i++) { assert.ok(await w.main.runOne(), `${why} ${i}`); w.s.clock.ms += 600_001 }
    assert.ok((await jobRow(j.jobId)).idleRuns < 3)
    assert.notEqual((await jobRow(j.jobId)).status, 'failed', why)
    away = false
    await w.drain()
    assert.equal((await jobRow(j.jobId)).status, 'done', why)
  }
})

test('a message to a job that runs gives it room to answer; a finished one starts a new stretch', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job('do it', { maxSteps: 60 })
  await t.q(`UPDATE "CoworkerJob" SET "steps" = 59 WHERE "id" = $1`, j.jobId)
  await say(t.db, asha, j.jobId, 'Also the roof', new Date(w.s.clock.ms))
  assert.equal((await jobRow(j.jobId)).maxSteps, 159)
  await t.q(`UPDATE "CoworkerJob" SET "maxSteps" = 500 WHERE "id" = $1`, j.jobId)
  await say(t.db, asha, j.jobId, 'And the walls', new Date(w.s.clock.ms))
  assert.equal((await jobRow(j.jobId)).maxSteps, 500, 'never less than it had')
})

test('a helper hears that its steps run out: it is told by what really ends the job', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn < 14 ? [['odd.look', {}]] : 'end'))
  await w.job('do it', { maxSteps: 20 })
  await w.drain()
  const told = w.heard.map((h) => /only (\d+) more step/.exec(h.note + h.all.slice(-900))?.[1]).filter(Boolean)
  assert.ok(told.length > 0 && Number(told[0]) <= 15 && Number(told[0]) > 5, told.join())
})

test('a helper that is sent back after eight days works again, as long as the job itself does', { skip }, async () => {
  const w = await makeWorld(t, (h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? 'first version' : `second version: ${/make it shorter/.test(h.all)}`
    return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'write' }]] : /Shorter please/.test(h.last) ? [['team.again', { coworker: 'w04', change: 'make it shorter' }]] : `I have ${/second version: true/.test(h.all) ? 'the second' : 'the first'}`
  })
  const { jobId } = await w.job()
  await w.drain()
  assert.match((await w.row(jobId)).answer!, /the first/)
  w.s.clock.ms += 8 * 86_400_000
  assert.ok((await say(t.db, asha, jobId, 'Shorter please', new Date(w.s.clock.ms))).ok)
  await w.drain()
  assert.match((await w.row(jobId)).answer!, /the second/)
})

test('no second look is paid for when the step would be refused anyway', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.coworker === 'look' ? '{"fit":"fits","why":"asked for"}' : h.turn === 1 ? [['mail.send', MAIL]] : 'end'), { secondLook: 'warn' })
  await t.q(`INSERT INTO "CoworkerSwitch" VALUES ('firm-a','tool','mail','admin',now())`)
  try {
    await w.job()
    await w.drain()
    assert.equal(w.heard.filter((h) => h.coworker === 'look').length, 0)
  } finally { await t.q(`DELETE FROM "CoworkerSwitch"`) }
  await w.job()
  await w.drain()
  assert.equal(w.heard.filter((h) => h.coworker === 'look').length, 1)
})

test('ended at a limit, the page may offer to go on; stopped by the person or failed, not. What shows the end is kept, and goes when it goes on', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job()
  await w.drain()
  const view = async () => (await new Desk({ db: t.db }).job(asha, j.jobId))!
  const put = (status: string, reason: string | null) => t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3, "shownBy" = '[{"what":"Ravi has it","step":"t1c0"}]'::jsonb WHERE "id" = $1`, j.jobId, status, reason)
  await put('done', null)
  assert.deepEqual([(await view()).canCarryOn, (await view()).shownBy], [false, [{ what: 'Ravi has it', step: 't1c0' }]])
  assert.equal(CAN_CARRY_ON.length, 2)
  for (const [reason, can] of [...CAN_CARRY_ON.map((x) => [x, true] as const), ['The person stopped it.', false] as const]) {
    await put('stopped', reason)
    assert.equal((await view()).canCarryOn, can, reason)
  }
  await say(t.db, asha, j.jobId, 'Go on', new Date(w.s.clock.ms))
  assert.deepEqual((await view()).shownBy, [])
})

// --- setup and titles -----------------------------------------------------------------------------------------------

test('a tool that comes or goes while a job waits: nothing done before changes, and it is seen from then on', { skip }, async () => {
  let words = ''
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['files.list', {}]] : 'Sent.'), { words: () => words })
  const { jobId } = await w.job()
  await w.drain()
  words = ' and I follow a new rule'
  await w.sayYes()
  words = ' and I follow a third rule'
  await w.drain()
  assert.deepEqual([(await jobRow(jobId)).status, w.drifted, w.s.world.effects.length], ['done', [], 1])
  const kept = await t.q<{ place: number; setup: string }>(`SELECT j."place", s."setup" FROM "CoworkerJobSetup" j JOIN "CoworkerSetup" s USING ("organizationId","hash") WHERE j."jobId" = $1 ORDER BY 1`, jobId)
  assert.deepEqual(kept.map((k) => (JSON.parse(k.setup) as { instructions: string }).instructions), ['I am w03', 'I am w03 and I follow a third rule'])
  // Those that no job uses go after a day.
  await t.q(`DELETE FROM "CoworkerJob"`)
  assert.equal(await t.db.tx((q) => cleanSetups(q, new Date(w.s.clock.ms + 3_600_000))), 0)
  assert.ok((await t.db.tx((q) => cleanSetups(q, new Date(w.s.clock.ms + 2 * 86_400_000)))) >= 2)
})

const LONG = 'Please read all the drawings of the Kothrud clinic and tell me which doors are too narrow for a stretcher to pass.'
test('a job has a title from its first moment, and the answer never waits for a better one', { skip }, async () => {
  let done = false
  const w = await makeWorld(t, async (h) => { if (h.coworker !== 'aside') return 'Two doors.'; done = (await jobRow(id)).status === 'done'; return 'Narrow doors in the clinic' })
  const made = await t.db.tx((q) => startJob(q, asha, { goal: LONG, coworkerId: 'w03', modelId: 'qwen' }, new Date(w.s.clock.ms)))
  assert.ok(made.ok, JSON.stringify(made))
  const id = made.id
  assert.deepEqual([(await jobRow(id)).titleBy, /^Please read all the drawings/.test((await jobRow(id)).title)], ['words', true])
  await w.drain()
  assert.equal(done, true, 'the answer stood already when the title was asked for')
  assert.deepEqual([(await jobRow(id)).title, (await jobRow(id)).titleBy], ['Narrow doors in the clinic', 'model'])
})

test('no title after a Stop, and none while the model is away', { skip }, async () => {
  const w = await makeWorld(t, () => 'x')
  const j = await w.job(LONG)
  const title = (status: string) => t.q(`UPDATE "CoworkerJob" SET "status" = $2 WHERE "id" = $1`, j.jobId, status).then(() => w.door.ask(issueTicket(j, 'model-door', keys, w.s.clock.ms), 'title', { messages: [{ role: 'system', text: 'a' }, { role: 'user', text: 'b' }], maxOutput: 10 }))
  for (const s of ['stopped', 'failed']) { const a = await title(s); assert.deepEqual([a.ok, !a.ok && a.why], [false, 'job-not-active'], s) }
  assert.equal((await title('done')).ok, true)
  const other = await w.door.ask(issueTicket(j, 'model-door', keys, w.s.clock.ms), 't9', { messages: [{ role: 'system', text: 'a' }, { role: 'user', text: 'b' }], maxOutput: 10 })
  assert.deepEqual([other.ok, !other.ok && other.why], [false, 'job-not-active'], 'only the title')
})

test('another model answers for the chosen one: the person reads it once', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn < 4 ? [['odd.look', {}]] : 'end'))
  const door = w.door as unknown as { ask: (...a: unknown[]) => Promise<{ ok: boolean }> }
  const real = door.ask.bind(door)
  door.ask = async (...a) => { const r = await real(...a); return r.ok ? { ...r, movedFrom: 'gone' } : r }
  const { jobId } = await w.job()
  await w.drain()
  assert.deepEqual((await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'note'`, jobId)).map((m) => m.text), ['gone does not answer now. q goes on in its place.'])
})

// --- the worker -----------------------------------------------------------------------------------------------------

const slowTool = (log: string[], ms: Record<string, number>): ToolDef => ({ id: 'slow', name: 'Slow', actions: { send: defineAction({ risk: 'S', args: z.strictObject({ name: z.string() }), summary: (a) => `Send ${a.name}`, run: async (a) => { log.push(`${a.name} begins`); await rest(ms[a.name] ?? 0); log.push(`${a.name} ends`); return { result: {}, label: 'work', outsideText: false } } }) } })
const approve = async (w: Awaited<ReturnType<typeof makeWorld>>): Promise<void> => { for (const a of await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "status" = 'waiting' ORDER BY "createdAt", "requestKey"`)) { assert.equal((await w.s.yes('firm-a', 'asha', [a.id])).ok, true); w.s.clock.ms += 1 } }

test('a slow upload of one job holds up no other job; inside a job the order is kept; a job that thinks long holds up nothing', { skip }, async () => {
  const log: string[] = []
  let think = false
  const script: Script = async (h) => {
    if (h.goal === 'think') { think = true; await until(() => log.includes('mail ends'), 'the mail while it thinks'); return 'thought' }
    return h.turn > 1 ? 'end' : h.goal === 'big' ? [['slow.send', { name: 'big' }], ['slow.send', { name: 'after big' }]] : [['slow.send', { name: 'mail' }]]
  }
  const w = await makeWorld(t, script, { more: () => [slowTool(log, { big: 1500, 'after big': 0, mail: 0 })] })
  const big = await w.job('big')
  const mail = await w.job('mail')
  await w.drain()
  const long = await w.job('think')
  const wrong: string[] = []
  const worker = new Worker({ db: t.db, gate: w.gate, door: w.door, runner: w.main, onError: (part, e) => { wrong.push(`${part} ${String(e)}`) } }, () => w.s.clock.ms)
  const going = worker.keepGoing(20)
  await until(() => think, 'the long job begins')
  await approve(w)
  await until(async () => (await Promise.all([big, mail, long].map((j) => jobRow(j.jobId)))).every((r) => r.status === 'done'), 'all three end')
  worker.stop()
  await going
  assert.ok(log.indexOf('mail ends') < log.indexOf('big ends'), log.join())
  assert.deepEqual(log.filter((l) => l.includes('big')), ['big begins', 'big ends', 'after big begins', 'after big ends'])
  assert.deepEqual(wrong, [])
})

test('one of several workers only runs jobs; stopping waits for what is being carried out', { skip }, async () => {
  const log: string[] = []
  const w = await makeWorld(t, (h) => (h.turn > 1 ? 'end' : [['slow.send', { name: 'x' }]]), { more: () => [slowTool(log, { x: 300 })] })
  const j = await w.job()
  const make = (jobsOnly: boolean): Worker => new Worker({ jobsOnly, db: t.db, gate: w.gate, door: w.door, runner: w.main }, () => w.s.clock.ms)
  const helper = make(true)
  const going = helper.keepGoing(10)
  await until(async () => (await jobRow(j.jobId)).status === 'waiting', 'the card')
  await approve(w)
  await rest(200)
  helper.stop()
  await going
  assert.deepEqual(log, [], 'it leaves what was approved to the first one')
  const first = make(false)
  const run = first.keepGoing(10)
  await until(() => log.length > 0, 'it begins')
  first.stop()
  await run
  assert.deepEqual(log, ['x begins', 'x ends'])
  assert.equal((await actions(j.jobId))[0]!.status, 'done')
})

test('what a crash left open is closed for every firm, also when its job ended long ago', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job()
  await w.drain()
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt","startedAt") VALUES ('left-open','firm-a',$1,'t9c0','mail','send','S','{}'::jsonb,repeat('a',64),'x','running',$2::timestamptz,$2::timestamptz)`, j.jobId, new Date(w.s.clock.ms).toISOString())
  w.s.clock.ms += 3_600_000
  await new Worker({ db: t.db, gate: w.gate, door: w.door, runner: w.main }, () => w.s.clock.ms).tick()
  assert.equal((await t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "id" = 'left-open'`))[0]!.status, 'unsure')
})

test('a change whose answer was lost and that was found done has no Undo, and the person is told so', { skip }, async () => {
  let mode: 'lost' | 'ok' = 'lost'
  let there = false
  const box: ToolDef = { id: 'box', name: 'Box', actions: { put: defineAction({ risk: 'C', args: z.strictObject({}), summary: () => 'Put it in the box', check: async () => ({ happened: there ? 'yes' : 'no' }), run: async () => { there = true; if (mode === 'lost') { mode = 'ok'; throw new Error('connection reset') } return { result: {}, label: 'work', outsideText: false } } }) } }
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [['box.put', {}]] : 'It is not certain.'), { more: () => [box], lookAfterMs: [0, 60_000] })
  const { jobId } = await w.job()
  await w.drain()
  there = false
  await w.sayYes()
  there = true
  await w.drain()
  w.s.clock.ms += 120_000
  await new Worker({ db: t.db, gate: w.gate, door: w.door, runner: w.main }, () => w.s.clock.ms).tick()
  const said = await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" IN ('news','note')`, jobId)
  const [a] = await actions(jobId)
  assert.equal(a!.wayBack, null)
  if (a!.status === 'done') assert.match(said.map((m) => m.text).join('\n'), /cannot be undone from here/, JSON.stringify([a!.status, a!.reason]))
  else assert.fail(`it was not looked up: ${a!.status}`)
})

test('a job is planned for what the machine really reads, not for what the list says', { skip }, async () => {
  let reads: number | null = 9000
  const w = await makeWorld(t, () => 'ok', { reads: () => reads })
  const room = async (): Promise<number> => {
    const { jobId } = await w.job()
    await w.drain()
    return (await t.q<{ room: number }>(`SELECT "room" FROM "CoworkerJob" WHERE "id" = $1`, jobId))[0]!.room
  }
  assert.equal(await room(), 9000)
  reads = null
  assert.equal(await room(), 9000, 'the last word stays')
  const plain = await makeWorld(t, () => 'ok', { reads: () => null })
  const { jobId } = await plain.job()
  await plain.drain()
  const [j] = await t.q<{ room: number }>(`SELECT "room" FROM "CoworkerJob" WHERE "id" = $1`, jobId)
  assert.ok(j!.room > 9000, 'a machine that says nothing: the list is believed')
})
