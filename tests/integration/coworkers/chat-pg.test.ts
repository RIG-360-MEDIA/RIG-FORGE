// Writing to a coworker while it works and after it finished (B03), on a real Postgres with a scripted model.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { typedAddresses } from '../../../lib/coworkers/coverage'
import { Desk } from '../../../lib/coworkers/desk'
import type { EngineTool } from '../../../lib/coworkers/engine'
import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, type ModelReply } from '../../../lib/coworkers/model-door'
import { Runner, stopJob } from '../../../lib/coworkers/runner'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { oddResult, fakeTools, freshDatabase, keys, setup, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

type Turn = { said: string[]; turn: number; last: string }
type Out = string | Array<[string, unknown]>
const MAIL = { to: 'client@example.com', text: 'hello' }
const tool = (gateName: string): EngineTool => ({ gateName, description: gateName, parameters: { type: 'object' } })

/** The reminder after a result has its own tests. */
const isNote = (m: { text: string }): boolean => m.text.startsWith('Keep in mind.')

async function world(script: (h: Turn) => Out | Promise<Out>) {
  await t.q(`DELETE FROM "CoworkerJob"`)
  const s = await setup(t)
  const now = () => s.clock.ms
  const asked: Turn[] = []
  const registry = new ToolRegistry(fakeTools(s.world))
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, stillHere: async () => true })
  const door = new ModelDoor({
    db: t.db, keys, now,
    call: async (_m, ask) => {
      const h: Turn = { said: ask.messages.filter((m) => m.role === 'user' && !isNote(m)).map((m) => m.text), turn: ask.messages.filter((m) => m.role === 'assistant').length + 1, last: ask.messages.filter((m) => !isNote(m)).at(-1)!.text }
      asked.push(h)
      const out = await script(h)
      const base = { tokensIn: 1, tokensOut: 1 }
      return typeof out === 'string' ? { ...base, text: out, toolCalls: [], finish: 'stop' } as ModelReply
        : { ...base, text: '', finish: 'tool-calls', toolCalls: out.map(([name, a], i) => ({ id: `x${i}`, name: name.replace('.', '__'), args: JSON.stringify(a) })) } as ModelReply
    },
  })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true) ON CONFLICT DO NOTHING`)
  const runner = new Runner({ db: t.db, gate, door, keys, now, coworker: async (_o, id) => ({ id, instructions: 'x', tools: ['web.search', 'mail.send', 'files.list'].map(tool) }), onError: (_j, e) => { throw e } })
  const desk = new Desk({ db: t.db, now })
  const j = await s.job({ status: 'queued' })
  await t.q(`UPDATE "CoworkerJob" SET "goal" = 'do it', "modelId" = 'qwen' WHERE "id" = $1`, j.jobId)
  const who = { orgId: j.orgId, userId: 'asha' }
  const drain = async () => { for (let i = 0; i < 50 && (await runner.runOne()); i++) s.clock.ms += 1 }
  const tell = (text: string) => { s.clock.ms += 1; return say(t.db, who, j.jobId, text, new Date(now())) }
  const view = async () => (await desk.job(who, j.jobId))!
  const talk = async () => (await view()).messages.map((m) => `${m.role}${m.read ? '' : ' (not read)'}: ${m.text}`)
  return { s, runner, gate, desk, who, id: j.jobId, drain, tell, view, talk, asked }
}

test('a follow-up after the answer: the same talk goes on, nothing old is asked or paid for again', { skip }, async () => {
  const w = await world((h) => (h.said.length === 1 ? 'first answer' : `heard ${h.said.slice(1).join(' + ')}`))
  await w.drain()
  assert.deepEqual([(await w.view()).status, await w.talk()], ['done', ['coworker: first answer']])
  assert.deepEqual(await w.tell('and the garage?'), { ok: true, reopened: true })
  assert.deepEqual((await w.talk()).at(-1), 'person (not read): and the garage?')
  await w.drain()
  assert.deepEqual(await w.talk(), ['coworker: first answer', 'person: and the garage?', 'coworker: heard and the garage?'])
  await w.tell('thanks')
  await w.tell('one more')
  await w.drain()
  assert.deepEqual((await w.talk()).slice(-3), ['person: thanks', 'person: one more', 'coworker: heard and the garage? + thanks + one more'])
  assert.deepEqual([w.asked.length, (await w.view()).answer], [3, 'heard and the garage? + thanks + one more'])
})

test('written while it works: read at the next step, in order', { skip }, async () => {
  const w = await world(async (h) => {
    if (h.turn === 1) { await w.tell('use plot 9'); return [['web.search', { words: 'a' }]] }
    return `did ${h.said[1]}`
  })
  await w.drain()
  assert.deepEqual(await w.talk(), ['person: use plot 9', 'coworker: did use plot 9'])
  assert.equal(w.asked.length, 2)
})

test('written at the very moment it finishes: never lost, and the earlier answer is kept once', { skip }, async () => {
  const w = await world(async (h) => {
    if (h.turn === 1) { await w.tell('wait, also this'); return 'finished' }
    return 'did that too'
  })
  await w.drain()
  assert.deepEqual([(await w.view()).status, (await w.talk()).sort()], ['done', ['coworker: did that too', 'coworker: finished', 'person: wait, also this']])
})

test('waiting for a yes: the message is read at once, and the card stays exactly as it was', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : `ok ${h.said.slice(1).filter((x) => !x.startsWith('Before this goes')).join(' + ')}`))
  await w.drain()
  const [card] = (await w.view()).waiting
  assert.deepEqual(await w.tell('copy Ravi next time'), { ok: true, reopened: false })
  await w.drain()
  const now = await w.view()
  assert.deepEqual([now.status, now.waiting[0]!.hash, w.s.world.effects.filter((e) => e.tool === 'mail.send').length], ['waiting', card!.hash, 0])
  assert.equal((await w.talk()).at(-1), 'coworker: ok copy Ravi next time\n\nOne thing still waits for your yes. It is not done yet.')
  assert.equal((await w.s.yes(w.who.orgId, 'asha', [card!.id])).ok, true)
  await w.gate.executeApproved(w.who.orgId, card!.id)
  await w.runner.wakeAfterAnswer(w.who.orgId, card!.id)
  await w.drain()
  assert.equal(w.s.world.effects.filter((e) => e.tool === 'mail.send').length, 1)
  assert.match((await w.view()).answer!, /^ok copy Ravi next time \+ The person said yes to .* and it is done/)
})

test('killed at every step while messages arrive: each is read once, at one step, and one mail goes out', { skip }, async () => {
  for (let kill = 1; kill <= 9; kill++) {
    let ops = 0
    let armed = true
    const w = await world((h) => (h.turn === 1 ? [['web.search', { words: 'a' }]] : h.turn === 2 ? [['mail.send', MAIL]] : `end ${h.said.length}`))
    await w.tell('first')
    const real = t.db.tx.bind(t.db)
    const db = { ...t.db, tx: ((fn: never) => { if (armed && ++ops === kill * 3) { armed = false; throw new Error('killed') } return real(fn) }) as typeof t.db.tx }
    const dying = new Runner({ ...(w.runner as unknown as { cfg: ConstructorParameters<typeof Runner>[0] }).cfg, db, onError: () => {} })
    for (let i = 0; i < 12; i++) {
      await dying.runOne().catch(() => {})
      w.s.clock.ms += 61_000
      if (i === 1) await w.tell('second')
      for (const c of (await w.view()).waiting) { await w.s.yes(w.who.orgId, 'asha', [c.id]); await w.gate.executeApproved(w.who.orgId, c.id); await w.runner.wakeAfterAnswer(w.who.orgId, c.id) }
    }
    assert.deepEqual([kill, (await w.view()).status, w.s.world.effects.filter((e) => e.tool === 'mail.send').length, (await w.talk()).filter((m) => m.includes('not read')).length], [kill, 'done', 1, 0])
    const last = w.asked.at(-1)!.said
    assert.deepEqual([last.filter((x) => x === 'first').length, last.filter((x) => x === 'second').length], [1, 1])
  }
})

test('after Stop: the person can go on; what was stopped is not done, and the coworker is told', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : `told: ${/person-stopped/.test(JSON.stringify(h)) || h.said.length > 1 ? 'yes' : 'no'}`))
  await w.drain()
  const [card] = (await w.view()).waiting
  await stopJob(t.db, w.who.orgId, 'asha', w.id, new Date(w.s.clock.ms))
  assert.deepEqual((await w.talk()), ['note: You stopped it.'])
  assert.equal((await w.tell('do not mail, just tell me')).ok, true)
  await w.drain()
  assert.deepEqual([(await w.view()).answer, w.s.world.effects.filter((e) => e.tool === 'mail.send').length], ['told: yes', 0])
  assert.equal((await w.s.yes(w.who.orgId, 'asha', [card!.id])).ok, false, 'the old card stays dead')
})

test('stopped for going in circles: the person can say how to go on', { skip }, async () => {
  const w = await world((h) => (h.said.length > 1 ? 'better' : [['files.list', { folder: '/a' }]]))
  await w.drain()
  assert.equal((await w.view()).status, 'stopped')
  await w.tell('look in /b instead')
  await w.drain()
  assert.deepEqual([(await w.view()).status, (await w.view()).answer], ['done', 'better'])
})

test('only the owner can write; empty, too long and too many are refused; private words make the talk private', { skip }, async () => {
  const w = await world(() => 'ok')
  for (const who of [{ orgId: w.who.orgId, userId: 'ravi' }, { orgId: 'other', userId: 'asha' }]) assert.deepEqual(await say(t.db, who, w.id, 'hi'), { ok: false, why: 'no-such-job' })
  assert.deepEqual(await w.tell('  '), { ok: false, why: 'empty' })
  assert.deepEqual(await w.tell('x'.repeat(8001)), { ok: false, why: 'empty' })
  await t.q(`UPDATE "CoworkerJob" SET "label" = 0 WHERE "id" = $1`, w.id)
  await w.tell('call me on 98765 43210')
  assert.deepEqual(await t.q(`SELECT "label" FROM "CoworkerJob" WHERE "id" = $1`, w.id), [{ label: 2 }])
  for (let i = 0; i < 199; i++) await w.tell(`m${i}`)
  assert.deepEqual(await w.tell('one more'), { ok: false, why: 'too-many-messages' })
})

test('addresses a person types may be opened without asking; others may not', { skip }, async () => {
  assert.deepEqual(typedAddresses('See https://a.example/x?y=1. (http://b.example/z), HTTPS://C.example! nothttps://d ftp://e'), ['https://a.example/x?y=1', 'http://b.example/z', 'HTTPS://C.example'])
  assert.deepEqual(typedAddresses('no address'), [])
})
