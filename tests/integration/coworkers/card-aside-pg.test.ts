// Work goes on beside an open yes card: what the person writes is read at once, an old yes never covers new words, and
// each thing is sent once, also when the worker dies anywhere. On a real Postgres with a scripted model.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { ASIDE_AFTER_MS, READ_ASIDE_AFTER_MS, withdrawAction } from '../../../lib/coworkers/card-aside'
import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import type { EngineTool } from '../../../lib/coworkers/engine'
import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, type ModelReply } from '../../../lib/coworkers/model-door'
import { Runner, stopJob } from '../../../lib/coworkers/runner'
import { ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { personTool } from '../../../lib/coworkers/tools-person'
import { oddResult, fakeTools, freshDatabase, keys, setup, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

type Turn = { said: string[]; turn: number; last: string; results: string[] }
type Out = string | Array<[string, unknown]>
const MAIL = { to: 'client@example.com', text: 'hello' }
const OTHER = { to: 'office@example.com', text: 'other' }
const tool = (gateName: string): EngineTool => ({ gateName, description: gateName, parameters: { type: 'object' }, ...(gateName === 'web.open' ? { risk: 'R' as const } : {}) })
const isNote = (m: { text: string }): boolean => /^(?:Keep in mind\.|Before this goes to the person)/.test(m.text)

/** The real mail tool says to whom it goes; the pretend one does not. */
const toPeople = (x: ToolDef): ToolDef => (x.id !== 'mail' ? x : { ...x, actions: { ...x.actions, send: { ...x.actions.send!, toWhom: ((a: { to: string }) => [a.to]) as never } } })

async function world(script: (h: Turn) => Out) {
  await t.q(`DELETE FROM "CoworkerJob"`)
  const s = await setup(t)
  const now = () => s.clock.ms
  const asked: Turn[] = []
  /** Steps whose question was no longer the same when the job was read again from the start. */
  const changed: string[] = []
  const registry = new ToolRegistry([...fakeTools(s.world).filter((x) => x.id !== 'person').map(toPeople), personTool({ withdraw: withdrawAction(t.db, now) })])
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, stillHere: async () => true })
  const door = new ModelDoor({
    db: t.db, keys, now, onDrift: (_job, step) => { changed.push(step) },
    call: async (_m, ask) => {
      const seen = ask.messages.filter((m) => !isNote(m))
      const h: Turn = { said: seen.filter((m) => m.role === 'user').map((m) => m.text), turn: seen.filter((m) => m.role === 'assistant').length + 1, last: seen.at(-1)!.text, results: seen.filter((m) => m.role === 'tool').map((m) => m.text) }
      asked.push(h)
      const out = script(h)
      const base = { tokensIn: 1, tokensOut: 1 }
      return typeof out === 'string' ? { ...base, text: out, toolCalls: [], finish: 'stop' } as ModelReply
        : { ...base, text: '', finish: 'tool-calls', toolCalls: out.map(([name, a], i) => ({ id: `x${i}`, name: name.replace('.', '__'), args: JSON.stringify(a) })) } as ModelReply
    },
  })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true) ON CONFLICT DO NOTHING`)
  const runner = new Runner({ db: t.db, gate, door, keys, now, coworker: async (_o, id) => ({ id, instructions: 'x', tools: ['web.search', 'web.open', 'mail.send', 'files.list', 'person.ask', 'person.withdraw'].map(tool) }), onError: (_j, e) => { throw e } })
  const desk = new Desk({ db: t.db, now })
  const j = await s.job({ status: 'queued' })
  await t.q(`UPDATE "CoworkerJob" SET "goal" = 'do it', "modelId" = 'qwen' WHERE "id" = $1`, j.jobId)
  const who = { orgId: j.orgId, userId: 'asha' }
  const drain = async (r = runner) => { for (let i = 0; i < 50 && (await r.runOne()); i++) s.clock.ms += 1 }
  const tell = (text: string) => { s.clock.ms += 1; return say(t.db, who, j.jobId, text, new Date(now())) }
  const view = async () => (await desk.job(who, j.jobId))!
  const sent = () => s.world.effects.filter((e) => e.tool === 'mail.send').map((e) => (e as unknown as { args?: { text?: string }; text?: string }).args?.text ?? JSON.stringify(e))
  const carryOut = async (id: string) => { await gate.executeApproved(who.orgId, id); await runner.wakeAfterAnswer(who.orgId, id) }
  const yes = async (id: string) => { const r = await s.yes(who.orgId, 'asha', [id]); if (r.ok) await carryOut(id); return r }
  return { s, runner, gate, who, id: j.jobId, drain, tell, view, sent, yes, asked, changed }
}
const count = (xs: readonly string[], re: RegExp): number => xs.filter((x) => re.test(x)).length

test('nobody answers for a while: the rest gets done, the card still needs its yes, and it goes out once', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['web.search', { words: 'a' }]] : `end ${h.said.length}`))
  await w.drain()
  assert.equal(w.asked.length, 1)
  w.s.clock.ms += ASIDE_AFTER_MS - 60_000
  await w.runner.wakeLost(w.who.orgId); await w.drain()
  assert.equal(w.asked.length, 1, 'not yet')
  w.s.clock.ms += 120_000
  await w.runner.wakeLost(w.who.orgId); await w.drain()
  assert.match(w.asked[1]!.results[0]!, /waits for the person's yes\. It is NOT done/)
  const v = await w.view()
  assert.deepEqual([v.status, v.waiting.length, w.sent().length], ['waiting', 1, 0])
  assert.match(v.messages.at(-1)!.text, /One thing still waits for your yes/)
  const calls = w.asked.length
  // Nothing is new, so it does not run round and round.
  await w.runner.wakeLost(w.who.orgId); await w.drain()
  assert.equal(w.asked.length, calls)
  assert.equal((await w.yes(v.waiting[0]!.id)).ok, true)
  await w.drain()
  const end = await w.view()
  assert.doesNotMatch(end.answer!, /still waits/)
  assert.deepEqual([end.status, w.sent().length, count(w.asked.at(-1)!.said, /said yes to .* and it is done/)], ['done', 1, 1])
})

test('a message changes the mail: the old card is taken back, its old yes covers nothing, the new one goes out', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['person.withdraw', { step: 't1c0' }]] : h.turn === 3 ? [['mail.send', { ...MAIL, text: 'hello, by Friday' }]] : 'end'))
  await w.drain()
  const [old] = (await w.view()).waiting
  await w.tell('say by Friday')
  await w.drain()
  const [next, ...more] = (await w.view()).waiting
  assert.equal(more.length, 0)
  assert.notEqual(next!.id, old!.id)
  assert.equal((await w.yes(old!.id)).ok, false)
  assert.equal(w.sent().length, 0)
  assert.equal((await w.yes(next!.id)).ok, true)
  await w.drain()
  const effects = JSON.stringify(w.s.world.effects)
  assert.deepEqual([(await w.view()).status, w.sent().length, effects.includes('by Friday')], ['done', 1, true])
})

test('it forgets to take the old card back: the new one to the same person puts it away by itself', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['mail.send', { ...MAIL, text: 'better' }]] : 'end'))
  await w.drain()
  const [old] = (await w.view()).waiting
  await w.tell('write it better')
  await w.drain()
  const open = (await w.view()).waiting
  assert.equal(open.length, 1)
  assert.equal((await w.yes(old!.id)).ok, false)
  await w.yes(open[0]!.id); await w.drain()
  assert.deepEqual([(await w.view()).status, w.sent().length], ['done', 1])
})

test('the same again while the card is open: no second card', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['mail.send', MAIL]] : 'end'))
  await w.drain()
  await w.tell('how is it going?')
  await w.drain()
  assert.equal((await w.view()).waiting.length, 1)
  assert.match(w.asked.at(-1)!.results.at(-1)!, /waits for the person already/)
})

test('a no with words to a card that was set aside reaches the coworker, and nothing goes out', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : `end ${h.said.length}`))
  await w.drain()
  await w.tell('hm')
  await w.drain()
  const [card] = (await w.view()).waiting
  assert.equal((await w.s.approvals.reject(w.who.orgId, 'asha', card!.id, 'too short')).ok, true)
  await w.runner.wakeAfterAnswer(w.who.orgId, card!.id)
  await w.drain()
  assert.match(w.asked.at(-1)!.said.at(-1)!, /The person said no to [^]*They wrote: "too short"/)
  assert.deepEqual([(await w.view()).status, w.sent().length], ['done', 0])
})

test('a no to a card that was set aside does not leave the job as one that could not finish', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.said.some((x) => /said no to/.test(x)) ? [['job.finish', { state: 'stuck', notDone: 'The mail: you said no to it', answer: 'The mail was not sent.' }]] : 'It waits for your yes.'))
  await w.drain()
  await w.tell('hm')
  await w.drain()
  const [card] = (await w.view()).waiting
  assert.equal((await w.s.approvals.reject(w.who.orgId, 'asha', card!.id)).ok, true)
  await w.runner.wakeAfterAnswer(w.who.orgId, card!.id)
  await w.drain()
  assert.match(w.asked.at(-1)!.said.at(-1)!, /The person said no to /)
  assert.deepEqual([(await w.view()).status, w.sent().length], ['done', 0])
})

test('a yes or a no to a card that was set aside changes nothing of what the coworker was told before', { skip }, async () => {
  for (const answer of ['yes', 'no'] as const) {
    const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : `end ${h.said.length}`))
    await w.drain()
    await w.tell('hm')
    await w.drain()
    const [card] = (await w.view()).waiting
    if (answer === 'yes') await w.yes(card!.id)
    else { assert.equal((await w.s.approvals.reject(w.who.orgId, 'asha', card!.id)).ok, true); await w.runner.wakeAfterAnswer(w.who.orgId, card!.id) }
    await w.drain()
    assert.equal((await w.view()).status, 'done')
    assert.deepEqual(w.changed, [], answer)
  }
})

test('Stop closes a card that was set aside: a yes after it sends nothing', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : 'end'))
  await w.drain()
  await w.tell('hm'); await w.drain()
  const [card] = (await w.view()).waiting
  await stopJob(t.db, w.who.orgId, 'asha', w.id, new Date(w.s.clock.ms))
  assert.equal((await w.yes(card!.id)).ok, false)
  assert.equal(w.sent().length, 0)
})

test('a question still holds the work up: its answer is what the work depends on', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'A or B?' }] }]] : 'end'))
  await w.drain()
  w.s.clock.ms += ASIDE_AFTER_MS * 3
  await w.runner.wakeLost(w.who.orgId); await w.drain()
  assert.deepEqual([(await w.view()).status, w.asked.length], ['waiting', 1])
})

test('killed anywhere: two mails set aside, a message in between, each goes out once and is told once', { skip }, async () => {
  for (let kill = 1; kill <= 14; kill++) {
    let ops = 0
    let armed = true
    const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 ? [['mail.send', OTHER]] : h.turn === 3 ? [['web.search', { words: 'a' }]] : `end ${h.said.length}`))
    const real = t.db.tx.bind(t.db)
    const db = { ...t.db, tx: ((fn: never) => { if (armed && ++ops === kill * 3) { armed = false; throw new Error('killed') } return real(fn) }) as typeof t.db.tx }
    const dying = new Runner({ ...(w.runner as unknown as { cfg: ConstructorParameters<typeof Runner>[0] }).cfg, db, onError: () => {} })
    for (let i = 0; i < 16; i++) {
      await dying.runOne().catch(() => {})
      w.s.clock.ms += 61_000
      if (i === 2) await w.tell('one more thing')
      await dying.wakeLost(w.who.orgId).catch(() => {})
      if (i > 6) for (const c of (await w.view()).waiting) await w.yes(c.id)
    }
    const last = w.asked.at(-1)!
    assert.deepEqual([kill, (await w.view()).status, w.sent().length], [kill, 'done', 2])
    for (const to of ['client', 'office']) assert.ok(count([...last.said, ...last.results], new RegExp(`(said yes to|^Done)[^]*`)) >= 2, `both are known as done, ${to}`)
    assert.equal(count(last.said, /one more thing/), 1)
  }
})

/** The job helps another one, has read outside text, and wants a page whose address stood nowhere. */
async function helper(script: (h: Turn) => Out) {
  const w = await world(script)
  const lead = await w.s.job({ status: 'waiting' })
  await t.q(`UPDATE "CoworkerJob" SET "statusReason" = 'waiting-for-helper' WHERE "id" = $1`, lead.jobId)
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2, "sawOutsideText" = true, "label" = 1 WHERE "id" = $1`, w.id, lead.jobId)
  const row = async () => (await t.q<{ status: string; answer: string | null }>(`SELECT "status","answer" FROM "CoworkerJob" WHERE "id" = $1`, w.id))[0]!
  const cards = () => t.q<{ id: string; status: string }>(`SELECT "id","status" FROM "CoworkerAction" WHERE "jobId" = $1 AND "reason" IS NOT NULL ORDER BY "createdAt"`, w.id)
  const later = async (ms: number) => { w.s.clock.ms += ms; await w.runner.wakeLost(w.who.orgId); await w.drain() }
  return { ...w, row, cards, later }
}
const PAGE = { url: 'https://nowhere.example.com/a' }

test('a helper is held up two minutes by one page that needs a yes, then ends without it and says so', { skip }, async () => {
  const w = await helper((h) => (h.turn === 1 ? [['web.open', PAGE]] : 'The fee is nil.'))
  await w.drain()
  assert.equal((await w.row()).status, 'waiting')
  await w.later(READ_ASIDE_AFTER_MS - 30_000)
  assert.equal(w.asked.length, 1, 'not yet')
  await w.later(60_000)
  const end = await w.row()
  assert.equal(end.status, 'done')
  assert.match(end.answer!, /The fee is nil\.[\s\S]*Not opened, because it needed a yes and nobody answered: .*nowhere\.example\.com/)
  const [card] = await w.cards()
  assert.equal(card!.status, 'cancelled')
  assert.equal((await w.yes(card!.id)).ok, false, 'a late yes opens nothing')
  assert.deepEqual(w.changed, [])
  // Asked for more later, it ends again and does not run round and round.
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'queued' WHERE "id" = $1`, w.id)
  await w.drain()
  assert.equal((await w.row()).status, 'done')
})

test('a helper whose mail waits for a yes does not end without it, and the page is opened when the yes comes in time', { skip }, async () => {
  const mail = await helper((h) => (h.turn === 1 ? [['mail.send', MAIL]] : 'Done.'))
  await mail.drain()
  await mail.later(READ_ASIDE_AFTER_MS + 60_000)
  assert.equal(mail.asked.length, 1, 'something that goes out is waited for as before')
  await mail.later(ASIDE_AFTER_MS)
  assert.deepEqual([(await mail.row()).status, mail.sent().length], ['waiting', 0])
  const page = await helper((h) => (h.turn === 1 ? [['web.open', PAGE]] : h.turn === 2 ? [['files.list', {}]] : `End. ${h.said.length}`))
  await page.drain()
  await page.yes((await page.cards())[0]!.id)
  await page.drain()
  const end = await page.row()
  assert.equal(end.status, 'done')
  assert.doesNotMatch(end.answer!, /Not opened/)
})
