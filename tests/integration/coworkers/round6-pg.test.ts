// The second attack on the core: a job that stopped in the middle of its turn, two that wait for each other in the
// database, and a spare model that reads less than the main one.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { z } from 'zod'

import { begunIn, say } from '../../../lib/coworkers/chat'
import { prismaCoworkerDb } from '../../../lib/coworkers/db'
import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, ModelFault } from '../../../lib/coworkers/model-door'
import { keepSetup } from '../../../lib/coworkers/setup-kept'
import { stopJob } from '../../../lib/coworkers/stop'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { defineAction, ToolRegistry } from '../../../lib/coworkers/tools'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld, type Say } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const MAIL = { to: 'ravi@x.example', text: 'Hello' }
const open = (n: number): [string, unknown] => ['web.open', { url: `https://a.example/${n}` }]
interface Row { requestKey: string; tool: string; status: string }
const actions = (job: string): Promise<Row[]> => t.q<Row>(`SELECT "requestKey","tool","status","reason" FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "createdAt","requestKey"`, job)

// --- stopped in the middle of a turn --------------------------------------------------------------------------------

/** Three rounds of one look each use up the steps; then a look and a mail are chosen together, or only the mail. */
const upToTheMail = (last: Say) => (h: { turn: number; last: string; all: string }): Say => (h.last.includes('Say where you stand') || h.last.includes('last words') ? 'I can (a) send the letter now or (b) first ask for the rate.' : h.turn <= 2 ? [open(h.turn)] : h.turn === 3 ? last : 'I will first ask for the rate.')

test('out of steps, then the person writes: the old step is not asked again, and it knows its own last words', { skip }, async () => {
  for (const [name, last, maxSteps] of [['the mail alone', [['mail.send', MAIL]], 2], ['a look, then the mail', [open(3), ['mail.send', MAIL]], 3]] as Array<[string, Say, number]>) {
    let after = 0
    const w = await makeWorld(t, (h) => (h.tools?.length === 0 ? 'I can (a) send the letter now or (b) first ask for the rate.' : !h.all.includes('Do not send. Do b.') ? upToTheMail(last)(h) : after++ === 0 ? [['files.list', {}]] : 'I will first ask for the rate.'))
    const j = await w.job('Send the letter to ravi@x.example', { maxSteps } as never)
    await w.drain()
    const ended = await w.row(j.jobId)
    assert.deepEqual([ended.status, ended.steps], ['stopped', maxSteps], name)
    assert.match(ended.answer!, /first ask for the rate/)
    const before = w.heard.length
    assert.equal((await say(t.db, asha, j.jobId, 'Do not send. Do b.', new Date(w.s.clock.ms += 1000))).ok, true)
    await w.drain()
    assert.deepEqual((await actions(j.jobId)).filter((a) => a.status === 'waiting'), [], `${name}: no card for what they said no to`)
    const [next] = w.heard.slice(before)
    assert.match(next!.all, /\(b\) first ask for the rate/, 'its own last words')
    assert.match(next!.all, /Do not send\. Do b\./)
    assert.ok(next!.all.indexOf('first ask for the rate') < next!.all.lastIndexOf('Do not send. Do b.'), 'in the order they were said')
    assert.match(next!.all, /Not done: the (?:job stopped before this|person wrote something new first)/)
    assert.equal((await w.row(j.jobId)).status, 'done')
    assert.equal((await actions(j.jobId)).filter((a) => a.tool === 'mail').length, 0)
    assert.equal(w.s.world.effects.filter((e) => e.tool === 'web.open').length, maxSteps, 'and nothing was looked at twice')
    assert.deepEqual((await actions(j.jobId)).filter((a) => a.tool === 'files').map((a) => a.status), ['done'], 'but its next step runs')
    if (maxSteps === 3) assert.match(next!.all, /a\.example\/3|Done \(step t3c0\)/, 'what was done in that turn is still known')
    // A later message goes through the same talk again: nothing of the old turn comes back.
    await say(t.db, asha, j.jobId, 'Thanks', new Date(w.s.clock.ms += 1000))
    await w.drain()
    assert.deepEqual([(await w.waiting()).length, w.drifted, w.faults, w.s.world.effects.filter((e) => e.tool === 'web.open').length], [0, [], [], maxSteps])
  }
})

test('stopped by the person while it worked: what they write next is read before anything else of that turn', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn > 1 ? 'I saw a page.' : [open(1), ['mail.send', MAIL]]))
  const { jobId: id } = await w.job('Look and send')
  await w.drain()
  assert.equal((await w.waiting()).length, 1)
  await stopJob(t.db, 'firm-a', 'asha', id, new Date(w.s.clock.ms))
  const before = w.heard.length
  await say(t.db, asha, id, 'Only tell me what you saw', new Date(w.s.clock.ms += 1000))
  await w.drain()
  assert.equal((await w.waiting()).length, 0)
  assert.match(w.heard[before]!.last, /^Only tell me what you saw/)
  assert.match(w.heard[before]!.all, /Done \(step t1c0\)/)
  assert.equal((await w.row(id)).status, 'done')
  assert.deepEqual((await actions(id)).map((a) => [a.requestKey, a.status]), [['t1c0', 'done'], ['t1c1', 'cancelled']])
})

test('a helper that ran out of steps and is sent back reads the wish first, and knows what it wrote', { skip }, async () => {
  const seen: string[] = []
  let looked = 0
  const w: Awaited<ReturnType<typeof makeWorld>> = await makeWorld(t, (h): Say => {
    if (h.coworker === 'w03') return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look around', want: 'a short list' }]] : h.turn === 2 ? [['team.again', { coworker: 'w04', change: 'Make it shorter' }]] : 'All done.'
    if (h.tools?.length === 0) { looked = w.s.world.effects.length; return 'So far I have seven of the nine names.' }
    if (h.all.includes('Make it shorter')) { seen.push(h.all); return 'Seven names.' }
    return [open(h.turn)]
  })
  const j = await w.job('Find the names')
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  assert.ok(seen.length >= 1)
  assert.match(seen[0]!, /So far I have seven of the nine names/)
  assert.ok(looked > 3)
  assert.equal(w.s.world.effects.length, looked, 'the look that was refused is not done after all')
  // It had stopped in the middle of a turn. The wish stands at that place, not at the next one.
  const [wish] = await t.q<{ turn: number }>(`SELECT m."turn" FROM "CoworkerMessage" m JOIN "CoworkerJob" c ON c."id" = m."jobId" WHERE c."parentJobId" = $1 AND m."role" = 'asks' ORDER BY m."seq" DESC LIMIT 1`, j.jobId)
  assert.equal(wish!.turn % 2, 1, `read at ${wish!.turn}`)
})

test('what was begun in the first turn is not mixed up with the tenth, and a new set of tools counts from the next place', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn <= 11 ? [['odd.look', {}]] : 'Done.'))
  const { jobId } = await w.job('Look eleven times', { maxSteps: 40 } as never)
  await w.drain()
  const end = await w.row(jobId)
  assert.deepEqual([end.status, end.statusReason, end.steps], ['done', null, 11], end.answer ?? '')
  assert.deepEqual(await t.db.tx((q) => begunIn(q, asha.orgId, jobId, 1)), ['t1c0'])
  assert.deepEqual(await t.db.tx((q) => begunIn(q, asha.orgId, jobId, 11)), ['t11c0'])
  const [{ heard }] = await t.q<{ heard: number }>(`SELECT "heard" FROM "CoworkerJob" WHERE "id" = $1`, jobId) as [{ heard: number }]
  const kept = await t.db.tx((q) => keepSetup(q, asha.orgId, jobId, { instructions: 'New rules', tools: [] }, new Date(w.s.clock.ms)))
  assert.deepEqual(kept.later.map((l) => [l.from, l.instructions]), [[heard + 1, 'New rules']])
})

// --- two that wait for each other --------------------------------------------------------------------------------------

test('messages, steps of three helpers, undos and ends at the same time: nobody is thrown out', { skip }, async () => {
  const clashes: unknown[] = []
  const db = prismaCoworkerDb(t.prisma, { onClash: (e) => clashes.push(e) })
  const w = await makeWorld(t, () => 'end')
  const lead = await w.job('lead')
  const more = new Date(w.s.clock.ms + 86_400_000).toISOString()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working', "maxSteps" = 5000, "deadlineAt" = $2::timestamptz WHERE "id" = $1`, lead.jobId, more)
  const kids: Array<typeof lead> = []
  for (let i = 0; i < 3; i++) {
    const k = await w.job(`part ${i}`)
    w.s.clock.ms += 5
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'working', "parentJobId" = $2, "maxSteps" = 5000, "deadlineAt" = $3::timestamptz WHERE "id" = $1`, k.jobId, lead.jobId, more)
    kids.push(k)
  }
  const look = { id: 'odd', name: 'Odd', actions: { look: defineAction({ risk: 'R' as const, args: z.object({ n: z.number() }).strict(), summary: () => 'look', run: async () => ({ result: { ok: 1 }, label: 'public' as const, outsideText: false }) }) } }
  const gate = new Gate({ db, tools: new ToolRegistry([look]), keys, now: () => w.s.clock.ms, stillHere: async () => true })
  const ticket = (k: (typeof kids)[number]) => issueTicket(k, 'gate', keys, w.s.clock.ms)
  let writing = true
  const helper = async (k: (typeof kids)[number]): Promise<number> => {
    let n = 0
    for (; writing || n < 40; n++) { const a = await gate.request({ ticket: ticket(k), requestKey: `t${n}c0`, tool: 'odd', action: 'look', args: { n } }); assert.equal(a.status, 'done', JSON.stringify(a)) }
    return n
  }
  const person = async (): Promise<void> => {
    try { for (let i = 0; i < 60; i++) assert.equal((await say(db, asha, lead.jobId, `message ${i}`, new Date(w.s.clock.ms))).ok, true) } finally { writing = false }
  }
  const [, ...steps] = await Promise.all([person(), ...kids.map(helper)])
  assert.ok(steps.every((n) => (n as number) >= 40), steps.join(' '))
  assert.deepEqual(clashes.map((e) => String((e as Error).message).slice(-300)), [], 'one order of locks everywhere')
  for (const k of [lead, ...kids]) assert.equal((await t.q(`SELECT 1 FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person'`, k.jobId)).length, 60)
  // And the end of the one that leads, with its helpers in the middle of their work.
  writing = true
  const ends = Promise.all(kids.map(async (k) => { for (let n = 1000; writing; n++) if ((await gate.request({ ticket: ticket(k), requestKey: `t${n}c0`, tool: 'odd', action: 'look', args: { n } })).status !== 'done') return })) // refused once the job has ended
  await new Promise((r) => setTimeout(r, 100))
  await stopJob(db, 'firm-a', 'asha', lead.jobId, new Date(w.s.clock.ms))
  writing = false
  await ends
  assert.equal(clashes.length, 0)
})

// --- a spare that reads less ------------------------------------------------------------------------------------------

test('a spare that cannot read so much: the job waits for its own model, which is then asked with the whole talk', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','small','s','s','http://small',true,3000,1000,0,0,'{tools}',true) ON CONFLICT DO NOTHING`)
  try {
    for (const saysItself of [false, true]) {
      // By the list it is too small, or only its machine says so.
      await t.q(`UPDATE "CoworkerModel" SET "backupId" = 'small' WHERE "id" = 'qwen'`)
      await t.q(`UPDATE "CoworkerModel" SET "contextTokens" = $1::int WHERE "id" = 'small'`, saysItself ? 500_000 : 3000)
      let away = true
      const asked: string[] = []
      const door = new ModelDoor({ db: t.db, keys, now: () => w.s.clock.ms, call: async (m) => {
        asked.push(m.id)
        if (m.id === 'small') throw new ModelFault('too-long', 'too much')
        if (away) throw new ModelFault('away', 'gone')
        return { text: 'read it all', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }
      } })
      const j = await w.job('long')
      await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, j.jobId)
      const ask = (key: string) => door.ask(issueTicket(j, 'model-door', keys, w.s.clock.ms), key, { messages: [{ role: 'user', text: 'word '.repeat(9000) }], tools: [], maxOutput: 500 })
      const first = await ask('t5')
      assert.deepEqual([first.ok, first.ok ? '' : first.why], [false, 'model-away'], 'it waits; the talk is not cut')
      away = false
      const second = await ask('t5')
      assert.ok(second.ok && second.reply.text === 'read it all' && second.modelId === 'qwen')
      assert.deepEqual(asked, saysItself ? ['qwen', 'small', 'qwen'] : ['qwen', 'qwen'])
    }
  } finally { await t.q(`UPDATE "CoworkerModel" SET "backupId" = NULL WHERE "id" = 'qwen'`); await t.q(`DELETE FROM "CoworkerModel" WHERE "id" = 'small'`) }
})
