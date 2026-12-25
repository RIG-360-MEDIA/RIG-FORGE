// Taking a change back, proof of a send and the title of a job, with the real gate, approvals, runner and database.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import { rename } from '../../../lib/coworkers/title'
import { defineAction, NotDoneError } from '../../../lib/coworkers/tools'
import { askUndo } from '../../../lib/coworkers/undo'
import { Worker } from '../../../lib/coworkers/worker'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
/** Where each thing really is. The tests judge this. */
let at: Record<string, string> = {}
let mode: 'ok' | 'lost' = 'ok'
const place = z.strictObject({ name: z.string(), to: z.string() })
const shelf = { id: 'shelf', name: 'Shelf', actions: {
  move: defineAction({
    risk: 'C', args: place, summary: (a) => `Move ${a.name} to ${a.to}`,
    run: async (a) => {
      const from = at[a.name]
      if (!from) throw new NotDoneError('not-there')
      at[a.name] = a.to
      if (mode === 'lost') throw new Error('connection reset')
      return { result: { from, to: a.to }, label: 'work', outsideText: false, proof: `Now in ${a.to}`, undo: { tool: 'shelf', action: 'move', args: { name: a.name, to: from }, still: a.to } }
    },
    changedSince: async (still, a) => (at[a.name] === still ? null : at[a.name] ? `it is in ${at[a.name]} now.` : 'it is not there any more.'),
    check: async (a) => ({ happened: at[a.name] === a.to ? 'yes' : 'no' }),
  }),
  make: defineAction({
    risk: 'C', args: z.strictObject({ name: z.string() }), summary: (a) => `Make ${a.name}`,
    run: async (a) => { at[a.name] = 'A'; return { result: { ok: true }, label: 'work', outsideText: false, undo: { tool: 'shelf', action: 'drop', args: { name: a.name }, still: 'A' } } },
  }),
  drop: defineAction({ risk: 'X', args: z.strictObject({ name: z.string() }), summary: (a) => `Delete ${a.name}`, changedSince: async (still, a) => (at[a.name] === still ? null : 'it was moved.'), run: async (a) => { delete at[a.name]; return { result: { ok: true }, label: 'work', outsideText: false } } }),
  post: defineAction({ risk: 'S', args: place, summary: (a) => `Send ${a.name}`, run: async (a) => ({ result: { ok: true }, label: 'work', outsideText: false, proof: 'Service\nnumber 18f3', undo: { tool: 'shelf', action: 'move', args: a, still: a.to } }) }),
  free: defineAction({ risk: 'C', args: z.strictObject({ name: z.string() }), summary: (a) => `Free ${a.name}`, run: async (a) => ({ result: { ok: true }, label: 'work', outsideText: false, undo: { tool: 'shelf', action: 'move', args: { name: a.name, to: 'A' } } }) }),
} }
const world = (script: Script, o = {}) => makeWorld(t, (h) => (h.coworker === 'aside' ? 'Move of the plan' : script(h)), { more: () => [shelf], lookAfterMs: [0], ...o })
const start = (): void => { at = { plan: 'A' }; mode = 'ok' }
type Row = { id: string; status: string; reason: string | null; undoes: string | null; summary: string; proof: string | null; wayBack: unknown; needsStepUp: boolean; requestKey: string; args: unknown }
const rows = (job: string) => t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "createdAt", "id"`, job)
const step = async (job: string, action = 'move') => (await t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = $2 AND "undoes" IS NULL`, job, action))[0]!
const moves: Script = (h) => (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : /took this back/.test(h.all) ? 'It is back in A.' : 'Moved to B.')
/** A finished job that moved the plan from A to B. */
async function moved(o = {}) {
  start()
  const w = await world(moves, o)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal(at.plan, 'B')
  assert.equal((await w.row(jobId)).status, 'done')
  w.s.clock.ms += 1000
  return { w, jobId, done: await step(jobId), now: () => new Date(w.s.clock.ms) }
}

test('a change is taken back after the job has ended: own card, own yes, once, and it is in the record', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  assert.equal(done.proof, 'Now in B')
  const desk = new Desk({ db: t.db, now: () => w.s.clock.ms })
  const view = async () => (await desk.job(asha, jobId))!.steps.find((s) => s.id === done.id)!
  assert.deepEqual([(await view()).canUndo, (await view()).undone, (await view()).proof], [true, false, 'Now in B'])
  const asked = await askUndo(t.db, asha, done.id, now())
  assert.ok(asked.ok)
  assert.equal(at.plan, 'B', 'pressing Undo changes nothing yet')
  assert.deepEqual(await askUndo(t.db, asha, done.id, now()), asked, 'pressed twice is one card')
  const card = (await desk.waiting(asha)).find((c) => c.id === asked.id)!
  assert.match(card.goal, /do it/)
  assert.deepEqual(card.details, { name: 'plan', to: 'A' })
  await w.sayYes()
  assert.equal(at.plan, 'A')
  assert.deepEqual([(await view()).canUndo, (await view()).undone], [false, true])
  assert.deepEqual(await askUndo(t.db, asha, done.id, now()), { ok: false, why: 'already-undone' })
  assert.equal((await w.row(jobId)).status, 'done', 'the job itself stays ended')
  const events = (await w.s.records('firm-a')).filter((r) => r.jobId === jobId).map((r) => r.event)
  assert.deepEqual(events.slice(-4), ['asked', 'approved', 'started', 'done'])
  assert.equal((await w.s.chain('firm-a')).ok, true)
})

test('the coworker hears it when the person writes again, and does not claim the change any more', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  await askUndo(t.db, asha, done.id, now())
  await w.sayYes()
  assert.equal((await say(t.db, asha, jobId, 'Where is the plan now?', now())).ok, true)
  await w.drain()
  assert.ok(w.heard.some((h) => /The person took this back: Move plan to B \(step t1c0\)\. It counts as not done/.test(h.all)))
  assert.match((await w.row(jobId)).answer!, /^It is back in A\./)
  assert.deepEqual(w.drifted, [])
})

test('a card that took something back is no earlier wish of the coworker: the same move asked later is not called a repeat', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : /Put it in A/.test(h.all) ? [['shelf.move', { name: 'plan', to: 'A' }]] : 'Moved.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  w.s.clock.ms += 1000
  const now = (): Date => new Date(w.s.clock.ms)
  const asked = await askUndo(t.db, asha, (await step(jobId)).id, now())
  assert.ok(asked.ok)
  await w.sayYes(); await w.drain()
  assert.equal(at.plan, 'A')
  at.plan = 'C' // moved by somebody, so the wish makes sense again
  w.s.clock.ms += 1000
  assert.ok((await say(t.db, asha, jobId, 'Put it in A please.', now())).ok)
  await w.drain()
  const cards = (await new Desk({ db: t.db, now: () => w.s.clock.ms }).waiting(asha)).filter((c) => c.jobId === jobId)
  assert.deepEqual(cards.map((c) => [c.details, c.repeat]), [[{ name: 'plan', to: 'A' }, false]])
})

test('a claim of what was taken back is corrected by the program', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : 'I have moved the file to B.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal((await w.row(jobId)).answer, 'I have moved the file to B.')
  const s = await step(jobId)
  assert.ok((await askUndo(t.db, asha, s.id, new Date(w.s.clock.ms))).ok)
  await w.sayYes()
  await say(t.db, asha, jobId, 'So?', new Date(w.s.clock.ms + 1))
  await w.drain()
  assert.match((await w.row(jobId)).answer!, /the record does not show that something was changed/)
})

test('no yes, a no, or somebody else: nothing is taken back', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  assert.deepEqual(await askUndo(t.db, { orgId: 'firm-a', userId: 'ravi' }, done.id, now()), { ok: false, why: 'not-found' })
  assert.deepEqual(await askUndo(t.db, { orgId: 'firm-b', userId: 'asha' }, done.id, now()), { ok: false, why: 'not-found' })
  const asked = await askUndo(t.db, asha, done.id, now())
  assert.ok(asked.ok)
  assert.equal((await w.approvals.reject('firm-a', 'asha', asked.id)).ok, true)
  assert.equal(at.plan, 'B')
  const again = await askUndo(t.db, asha, done.id, now())
  assert.ok(again.ok && again.id !== asked.id, 'after a no it can be asked again')
  assert.equal((await w.s.yes('firm-a', 'ravi', [again.id])).ok, false)
  assert.equal(at.plan, 'B')
  await t.q(`UPDATE "CoworkerAction" SET "expiresAt" = $2::timestamptz WHERE "id" = $1`, again.id, now().toISOString())
  w.s.clock.ms += 1000
  assert.equal((await w.s.yes('firm-a', 'asha', [again.id])).ok, false, 'a late yes does not count')
  assert.equal(at.plan, 'B')
  assert.equal((await rows(jobId)).filter((r) => r.undoes).length, 2)
})

test('two presses at the same moment make one card', { skip }, async () => {
  const { done, now } = await moved()
  const got = await Promise.all([1, 2, 3, 4].map(() => askUndo(t.db, asha, done.id, now())))
  assert.equal(new Set(got.map((g) => (g.ok ? g.id : g.why))).size, 1)
})

test('somebody changed it since: nothing is taken back, and the person reads what changed', { skip }, async () => {
  for (const [now, words] of [['C', /Nothing was taken back, because it was changed since: it is in C now\./], [undefined, /it is not there any more/]] as const) {
    const { w, jobId, done, now: when } = await moved()
    const asked = await askUndo(t.db, asha, done.id, when())
    assert.ok(asked.ok)
    if (now) at.plan = now; else delete at.plan
    await w.sayYes()
    assert.equal(at.plan, now, 'the work of the other person stays')
    const row = (await rows(jobId)).find((r) => r.id === asked.id)!
    assert.deepEqual([row.status, row.reason], ['failed', 'changed-since'])
    const view = (await new Desk({ db: t.db, now: () => w.s.clock.ms }).job(asha, jobId))!
    assert.match(JSON.stringify([view.steps, view.messages]), words)
    assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'news' AND "text" ~ 'took this back'`, jobId)).length, 0, 'the coworker is not told that it was undone')
  }
})

test('a helper did it: the person reads why it was not taken back in their own talk, not in one they never see', { skip }, async () => {
  start()
  const w = await world((h) => (h.coworker === 'w04' ? (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : 'It is in B.') : h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'Move the plan to B' }]] : 'Done.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal(at.plan, 'B')
  w.s.clock.ms += 1000
  const [done] = await t.q<{ id: string; jobId: string }>(`SELECT a."id", a."jobId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" WHERE j."parentJobId" = $1 AND a."action" = 'move'`, jobId)
  assert.ok(done && done.jobId !== jobId, 'the helper did it')
  const asked = await askUndo(t.db, asha, done.id, new Date(w.s.clock.ms))
  assert.ok(asked.ok)
  at.plan = 'C'
  await w.sayYes()
  assert.equal(at.plan, 'C')
  const view = (await new Desk({ db: t.db, now: () => w.s.clock.ms }).job(asha, jobId))!
  assert.match(JSON.stringify(view.messages), /it is in C now/)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'note'`, done.jobId)).length, 0)
})

test('an undo can be taken back too: the change counts as done again, and can be undone once more', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  const first = await askUndo(t.db, asha, done.id, now())
  assert.ok(first.ok)
  await w.sayYes()
  assert.equal(at.plan, 'A')
  w.s.clock.ms += 1000
  const back = await askUndo(t.db, asha, first.id, now())
  assert.ok(back.ok)
  await w.sayYes()
  assert.equal(at.plan, 'B')
  const news = await t.q<{ news: unknown }>(`SELECT "news" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'news' ORDER BY "seq"`, jobId)
  assert.deepEqual(news.map((n) => n.news), [{ step: 't1c0', state: 'failed', undone: true }, { step: 't1c0', state: 'done', again: true }])
  const view = async () => (await new Desk({ db: t.db, now: () => w.s.clock.ms }).job(asha, jobId))!.steps.find((s) => s.id === done.id)!
  assert.deepEqual([(await view()).canUndo, (await view()).undone], [true, false])
  w.s.clock.ms += 1000
  assert.ok((await askUndo(t.db, asha, done.id, now())).ok)
  await w.sayYes()
  assert.equal(at.plan, 'A')
  assert.deepEqual([(await view()).canUndo, (await view()).undone], [false, true])
})

test('a card that ran out is no reason to have no Undo: a new one is made', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  const old = await askUndo(t.db, asha, done.id, now())
  assert.ok(old.ok)
  w.s.clock.ms += 25 * 3_600_000
  const fresh = await askUndo(t.db, asha, done.id, now())
  assert.ok(fresh.ok && fresh.id !== old.id)
  assert.equal((await rows(jobId)).find((r) => r.id === old.id)!.status, 'expired')
  await w.sayYes()
  assert.equal(at.plan, 'A')
})

test('a tool whose undo does not look at what others changed gets no Undo at all', { skip }, async () => {
  start()
  const told: string[] = []
  const w = await world((h) => (h.turn === 1 ? [['shelf.free', { name: 'plan' }]] : 'Freed.'))
  ;(w.gate as unknown as { cfg: { oddResult: (tool: string, trouble: string) => void } }).cfg.oddResult = (tool, trouble) => { told.push(`${tool}: ${trouble}`) }
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const s = await step(jobId, 'free')
  assert.deepEqual([s.status, s.wayBack], ['done', null])
  assert.match(told.join(), /shelf\.free: its undo does not look at what others changed since/)
})

test('what cannot be taken back: a send, a delete, a read, an old one, and one that did not happen', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.post', { name: 'plan', to: 'x' }]] : h.turn === 2 ? [['shelf.move', { name: 'gone', to: 'B' }]] : 'End.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain(); await w.sayYes(); await w.drain()
  const now = () => new Date(w.s.clock.ms)
  const sent = await step(jobId, 'post')
  assert.deepEqual([sent.status, sent.proof, sent.wayBack], ['done', 'Service number 18f3', null])
  assert.deepEqual(await askUndo(t.db, asha, sent.id, now()), { ok: false, why: 'nothing-to-undo' })
  const failed = await step(jobId)
  assert.deepEqual([failed.status, failed.proof, failed.wayBack], ['failed', null, null])
  assert.deepEqual(await askUndo(t.db, asha, failed.id, now()), { ok: false, why: 'nothing-to-undo' })
  const m = await moved()
  m.w.s.clock.ms += 31 * 86_400_000
  assert.deepEqual(await askUndo(t.db, asha, m.done.id, m.now()), { ok: false, why: 'too-old' })
})

test('taking back something new is a delete: it needs the device check', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.make', { name: 'note' }]] : 'Made.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const asked = await askUndo(t.db, asha, (await step(jobId, 'make')).id, new Date(w.s.clock.ms))
  assert.ok(asked.ok)
  assert.deepEqual(await w.s.yes('firm-a', 'asha', [asked.id], { check: false }), { ok: false, why: 'check-needed' })
  assert.equal(at.note, 'A')
  await w.sayYes()
  assert.equal(at.note, undefined)
})

test('a senior named for this kind of change decides about taking it back too', { skip }, async () => {
  const { w, done, now } = await moved()
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","seniorUserId","createdBy") VALUES ('r-undo','firm-a','senior','shelf','move','boss','admin')`)
  try {
    const asked = await askUndo(t.db, asha, done.id, now())
    assert.ok(asked.ok)
    assert.equal((await w.s.yes('firm-a', 'asha', [asked.id])).ok, false)
    assert.deepEqual(await w.s.yes('firm-a', 'boss', [asked.id], { check: false }), { ok: false, why: 'check-needed' }, 'what a senior must agree to always needs their device')
    assert.equal((await w.s.yes('firm-a', 'boss', [asked.id])).ok, true)
    await w.gate.executeApproved('firm-a', asked.id)
    assert.equal(at.plan, 'A')
  } finally { await t.q(`DELETE FROM "CoworkerRule" WHERE "id" = 'r-undo'`) }
})

test('the senior of the step decides about taking it back, also when the way back is another action, before the senior of that one', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.make', { name: 'note' }]] : 'Made.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const made = (await step(jobId, 'make')).id
  const rule = (id: string, action: string, senior: string, person: string | null = null) => t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","seniorUserId","createdBy") VALUES ($1,'firm-a','senior','shelf',$2,$3,$4,'admin')`, id, action, person, senior)
  const senior = async () => { const u = await askUndo(t.db, asha, made, new Date(w.s.clock.ms)); assert.ok(u.ok); const [a] = await t.q<{ seniorUserId: string | null }>(`SELECT "seniorUserId" FROM "CoworkerAction" WHERE "id" = $1`, u.id); await t.q(`UPDATE "CoworkerAction" SET "status" = 'expired' WHERE "id" = $1`, u.id); return a!.seniorUserId }
  try {
    await rule('u-other', 'make', 'boss', 'ravi')
    assert.equal(await senior(), null, 'a rule for somebody else')
    await rule('u-drop', 'drop', 'ravi')
    assert.equal(await senior(), 'ravi')
    await rule('u-make', 'make', 'boss')
    assert.equal(await senior(), 'boss')
    const asked = await askUndo(t.db, asha, made, new Date(w.s.clock.ms))
    assert.ok(asked.ok)
    for (const u of ['asha', 'ravi']) assert.equal((await w.s.yes('firm-a', u, [asked.id])).ok, false, u)
    assert.equal(at.note, 'A')
    assert.equal((await w.s.yes('firm-a', 'boss', [asked.id])).ok, true)
    await w.gate.executeApproved('firm-a', asked.id)
    assert.equal(at.note, undefined)
  } finally { await t.q(`DELETE FROM "CoworkerRule" WHERE "id" LIKE 'u-%'`) }
})

test('an answer that got lost is looked up again, and the coworker hears of it once', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  const asked = await askUndo(t.db, asha, done.id, now())
  assert.ok(asked.ok)
  mode = 'lost'
  await w.sayYes()
  assert.equal(at.plan, 'A')
  assert.equal((await rows(jobId)).find((r) => r.id === asked.id)!.status, 'done')
  const news = await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'news'`, jobId)
  assert.equal(news.length, 1)
  assert.match(news[0]!.text, /took this back/)
})

test('while a job still works, an open Undo card holds nothing up', { skip }, async () => {
  start()
  const w = await world((h) => (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : h.turn === 2 ? [['mail.send', { to: 'a@b.example', text: 'hi' }]] : 'Sent.'))
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const asked = await askUndo(t.db, asha, (await step(jobId)).id, new Date(w.s.clock.ms))
  assert.ok(asked.ok)
  const mail = (await rows(jobId)).find((r) => r.status === 'waiting' && !r.undoes)!
  assert.equal((await w.s.yes('firm-a', 'asha', [mail.id])).ok, true)
  await w.gate.executeApproved('firm-a', mail.id)
  await w.main.wakeAfterAnswer('firm-a', mail.id)
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'done')
  assert.equal((await rows(jobId)).find((r) => r.id === asked.id)!.status, 'waiting')
})

test('the worker carries it out and closes what a crash left open, also when no job is running', { skip }, async () => {
  const { w, jobId, done, now } = await moved()
  const worker = new Worker({ db: t.db, gate: w.gate, door: w.door, runner: w.main, onError: (_p, e) => { throw e } }, () => w.s.clock.ms)
  const first = await askUndo(t.db, asha, done.id, now())
  assert.ok(first.ok)
  await w.s.yes('firm-a', 'asha', [first.id])
  // It died just after it began.
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = $2::timestamptz WHERE "id" = $1`, first.id, now().toISOString())
  w.s.clock.ms += 3_600_000
  await worker.tick()
  assert.notEqual((await rows(jobId)).find((r) => r.id === first.id)!.status, 'running')
  const m = await moved()
  const w2 = new Worker({ db: t.db, gate: m.w.gate, door: m.w.door, runner: m.w.main }, () => m.w.s.clock.ms)
  const asked = await askUndo(t.db, asha, m.done.id, m.now())
  assert.ok(asked.ok)
  await m.w.s.yes('firm-a', 'asha', [asked.id])
  await w2.tick()
  assert.equal(at.plan, 'A')
})

test('the way back and the proof cannot be changed afterwards, only wiped', { skip }, async () => {
  const { done } = await moved()
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "wayBack" = '{"tool":"shelf","action":"drop","args":{"name":"plan"}}'::jsonb WHERE "id" = $1`, done.id), /way back/)
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "proof" = 'other' WHERE "id" = $1`, done.id), /proof/)
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "undoes" = 'x' WHERE "id" = $1`, done.id), /cannot be changed/)
  await t.q(`UPDATE "CoworkerAction" SET "wayBack" = NULL, "proof" = NULL WHERE "id" = $1`, done.id)
})

// --- titles ---------------------------------------------------------------------------------------------------------

const LONG = 'Please read all the drawings of the Kothrud clinic and tell me which doors are too narrow for a stretcher to pass.'
const titleOf = async (id: string) => (await t.q<{ title: string | null; titleBy: string | null }>(`SELECT "title","titleBy" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!

test('a job gets a short title once, from its own model; the person can change it and then it stays', { skip }, async () => {
  start()
  let asked = 0
  const w = await makeWorld(t, (h) => { if (h.coworker !== 'aside') return 'Two doors.'; asked += 1; return 'Narrow doors, Kothrud clinic' })
  const { jobId } = await w.job(LONG)
  await w.drain()
  assert.deepEqual(await titleOf(jobId), { title: 'Narrow doors, Kothrud clinic', titleBy: 'model' })
  await say(t.db, asha, jobId, 'And the stairs?', new Date(w.s.clock.ms))
  await w.drain()
  assert.equal(asked, 1, 'one title for a talk')
  assert.equal(await rename(t.db, { orgId: 'firm-a', userId: 'ravi' }, jobId, 'Mine'), false)
  assert.equal(await rename(t.db, asha, jobId, ' \n '), false)
  assert.equal(await rename(t.db, asha, jobId, ' Stretcher\n doors '), true)
  await say(t.db, asha, jobId, 'And the lifts?', new Date(w.s.clock.ms))
  await w.drain()
  assert.deepEqual(await titleOf(jobId), { title: 'Stretcher doors', titleBy: 'person' })
  assert.equal(asked, 1)
  assert.equal((await new Desk({ db: t.db }).jobs(asha)).find((j) => j.id === jobId)!.title, 'Stretcher doors')
})

test('a bad title or no answer: the first words are the title, and the job is not held up', { skip }, async () => {
  for (const bad of ['Sure!\nHere is a title', 'https://evil.example']) {
    const w = await makeWorld(t, (h) => (h.coworker === 'aside' ? bad : 'Two doors.'))
    const { jobId } = await w.job(LONG)
    await w.drain()
    const got = await titleOf(jobId)
    assert.equal(got.titleBy, 'words')
    assert.match(got.title!, /^Please read all the drawings of the Kothrud clinic/)
    assert.equal((await w.row(jobId)).status, 'done')
  }
  const short = await makeWorld(t, () => 'ok')
  const { jobId } = await short.job('Read the tender')
  await short.drain()
  assert.deepEqual(await titleOf(jobId), { title: 'Read the tender', titleBy: 'words' })
  assert.equal(short.heard.filter((h) => h.coworker === 'aside').length, 0, 'a short request needs no model')
})
