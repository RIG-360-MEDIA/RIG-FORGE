// An answer that got lost: Forge looks by itself whether the thing happened, tells the coworker and the person, and
// never does it twice. On a real Postgres with the real gate, engine and runner; only the model and the tool are pretend.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import { appeared } from '../../../lib/coworkers/look-back'
import { defineAction, type LookContext, type ToolDef } from '../../../lib/coworkers/tools'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const LOOKS = [1, 60_000, 600_000]

/** A letter box whose answers get lost. `sees` says at which look the letter can be seen (99 = never). */
function box(sees: number, blind = false) {
  const seen: Array<{ last: boolean; startedAt: Date; user: string }> = []
  let posted = 0
  const tool: ToolDef = { id: 'box', name: 'Letter box', actions: {
    post: defineAction({
      risk: 'C', args: z.strictObject({ text: z.string() }), summary: (a) => `Post "${a.text}"`,
      run: async () => { posted += 1; throw new Error('line lost') },
      check: blind ? undefined : async (_a, c: LookContext) => { seen.push({ last: c.last, startedAt: c.startedAt, user: c.userId }); return appeared(seen.length >= sees, c) },
    }),
  } }
  return { tool, seen, posted: () => posted }
}
const world = (script: Script, b: ReturnType<typeof box>, o: WorldOptions = {}) => makeWorld(t, script, { more: () => [b.tool], lookAfterMs: LOOKS, ...o })
const action = async (jobId: string) => (await t.q<{ status: string; reason: string; told: boolean; looks: number; lookAt: Date | null; clearedAt: Date | null }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'box'`, jobId))[0]!
const news = (jobId: string) => t.q<{ role: string; text: string; turn: number | null }>(`SELECT * FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'news' ORDER BY "seq"`, jobId)

test('seen at the first look: the coworker only hears that it was done, and it was done once', { skip }, async () => {
  const b = box(1)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : `heard: ${/Done \(step t1c0\)[^]*did happen/.test(h.all)}`), b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal((await w.row(jobId)).answer, 'heard: true')
  assert.equal(b.posted(), 1)
  assert.deepEqual([(await action(jobId)).status, (await action(jobId)).reason, (await action(jobId)).told], ['done', 'looked-again', false])
  assert.equal(b.seen[0]!.user, 'asha')
  assert.deepEqual(w.drifted, [])
})

test('seen only later: the coworker works on with "not sure", then hears the news in its talk; its first words stay as they were', { skip }, async () => {
  const b = box(2)
  const w = await world(async (h) => {
    if (h.turn === 1) return [['box.post', { text: 'hi' }]]
    if (h.turn === 2) { assert.match(h.last, /cannot tell whether this happened/); w.s.clock.ms += 61_000; assert.equal(await w.gate.lookAgain(), 1); return [['odd.look', {}]] }
    return `end: ${h.all.includes('did happen. Do not do it again.')}`
  }, b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const r = await w.row(jobId)
  assert.deepEqual([r.status, r.answer], ['done', 'end: true'])
  assert.equal(b.posted(), 1)
  assert.equal((await action(jobId)).status, 'done')
  assert.match((await news(jobId))[0]!.text, /^Forge looked again: "Post "hi"" \(step t1c0\) did happen\. Do not do it again\.$/)
  assert.deepEqual(w.drifted, [], 'nothing it was told before has changed')
})

test('never seen: only the last look says no. The job had ended; the person reads it there, and nothing starts again', { skip }, async () => {
  const b = box(99)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'I posted it, but Forge is not sure. Please check.'), b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal((await w.row(jobId)).status, 'done')
  assert.equal((await action(jobId)).status, 'unsure')
  assert.equal(await w.gate.lookAgain(), 0, 'not due yet')
  assert.equal(b.seen.length, 1)
  w.s.clock.ms += 60_001
  assert.equal(await w.gate.lookAgain(), 0)
  assert.deepEqual([b.seen.length, (await action(jobId)).status], [2, 'unsure'])
  w.s.clock.ms += 600_001
  assert.equal(await w.gate.lookAgain(), 1)
  assert.deepEqual(b.seen.map((s) => s.last), [false, false, true])
  const a = await action(jobId)
  assert.deepEqual([a.status, a.reason, a.lookAt], ['failed', 'did-not-happen', null])
  await w.drain()
  assert.equal((await w.row(jobId)).runs, 2, 'no new run for this')
  const view = (await new Desk({ db: t.db }).job(asha, jobId))!
  assert.deepEqual(view.messages.filter((m) => /looked again/.test(m.text)).map((m) => [m.role, /did not happen/.test(m.text)]), [['note', true]])
  assert.equal(await w.gate.lookAgain(), 0, 'and then it is over')
  const log = await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "actionId" IS NOT NULL ORDER BY "seq" DESC LIMIT 1`)
  assert.match(log[0]!.summary, /Forge looked again/)
})

test('two workers, a tool that breaks while looking, a person who left, a tool that cannot look', { skip }, async () => {
  const b = box(99)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'end'), b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  w.s.clock.ms += 60_001
  await Promise.all([w.gate.lookAgain(), w.gate.lookAgain(), w.gate.lookAgain()])
  assert.equal(b.seen.length, 2, 'one look, whoever asks')
  w.s.world.left.add('asha')
  w.s.clock.ms += 600_001
  await w.gate.lookAgain()
  assert.equal(b.seen.length, 2, 'nobody looks into the things of someone who left')
  assert.equal((await action(jobId)).status, 'unsure')

  const broken: ToolDef = { id: 'box', name: 'Box', actions: { post: defineAction({ risk: 'C', args: z.strictObject({ text: z.string() }), summary: () => 'Post', run: async () => { throw new Error('line lost') }, check: async () => { throw new Error('also lost') } }) } }
  const w2 = await makeWorld(t, (h) => (h.turn === 1 ? [['box.post', { text: 'x' }]] : 'end'), { more: () => [broken], lookAfterMs: LOOKS })
  const j2 = await w2.job()
  await w2.drain(); await w2.sayYes(); await w2.drain()
  assert.equal((await action(j2.jobId)).status, 'unsure', 'a look that fails says nothing')

  const w3 = await world((h) => (h.turn === 1 ? [['box.post', { text: 'x' }]] : 'end'), box(1, true))
  const j3 = await w3.job()
  await w3.drain(); await w3.sayYes(); await w3.drain()
  assert.deepEqual([(await action(j3.jobId)).status, (await action(j3.jobId)).lookAt], ['unsure', null])
})

test('cut off by a crash in the middle of the sending: looked up as well, before the coworker is told anything', { skip }, async () => {
  const b = box(1)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : `heard: ${/Done \(step t1c0\)[^]*did happen/.test(h.all)}`), b)
  const { jobId } = await w.job()
  await w.drain()
  const [a] = await w.waiting()
  assert.equal((await w.s.yes('firm-a', 'asha', [a!.id])).ok, true)
  // The worker took it up and died.
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = to_timestamp($2::float8 / 1000) WHERE "id" = $1`, a!.id, w.s.clock.ms)
  w.s.clock.ms += 3_600_000
  assert.equal((await w.gate.sweep('firm-a')).unsure, 1)
  w.s.clock.ms += 10
  assert.equal(await w.gate.lookAgain(), 1)
  await w.main.wakeAfterAnswer('firm-a', a!.id)
  await w.drain()
  assert.equal((await w.row(jobId)).answer, 'heard: true')
  assert.equal(b.posted(), 0, 'nothing was done a second time')
  assert.equal((await news(jobId)).length, 0, 'it never heard "not sure", so there is nothing to put right')
})

test('stopped in the middle of the sending: the person hears later what became of it', { skip }, async () => {
  const b = box(1)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'end'), b)
  const { jobId } = await w.job()
  await w.drain()
  const [a] = await w.waiting()
  assert.equal((await w.s.yes('firm-a', 'asha', [a!.id])).ok, true)
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = to_timestamp($2::float8 / 1000) WHERE "id" = $1`, a!.id, w.s.clock.ms)
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped' WHERE "id" = $1`, jobId)
  w.s.clock.ms += 3_600_000
  await w.gate.sweep('firm-a')
  w.s.clock.ms += 10
  assert.equal(await w.gate.lookAgain(), 1)
  assert.match((await news(jobId))[0]!.text, /did happen/)
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'stopped', 'news starts nothing')
})

test('a helper had it, and the helper is finished: the one that leads hears it, without a step it does not know', { skip }, async () => {
  const b = box(99)
  const w = await world((h) => (h.coworker === 'w04' ? (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'posted, not sure') : h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'post it' }]] : 'end'), b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal((await w.row(jobId)).status, 'done')
  w.s.clock.ms += 60_001
  await w.gate.lookAgain()
  w.s.clock.ms += 600_001
  assert.equal(await w.gate.lookAgain(), 1)
  assert.deepEqual((await news(jobId)).map((m) => m.text), ['Forge looked again: "Post "hi"" did not happen.'])
  const [helper] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "parentJobId" = $1`, jobId)
  assert.equal((await news(helper!.id)).length, 0)
})

test('after the news it waits for a yes: running again, it is still told "not sure" where it was told so; the later check knows better', { skip }, async () => {
  const b = box(2)
  const w = await world(async (h) => {
    if (h.turn === 1) return [['box.post', { text: 'hi' }]]
    if (h.turn === 2) { w.s.clock.ms += 61_000; assert.equal(await w.gate.lookAgain(), 1); return [['odd.look', {}]] }
    if (h.turn === 3) return [['files.move', { folder: '/in', name: 'a.pdf' }]]
    return /^Before this goes to the person/.test(h.last) ? `final ${/box\.post[^\n]*: done/.test(h.last)} ${/box\.post[^\n]*unsure/.test(h.last)}` : 'I posted it and moved the file.'
  }, b)
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain(); await w.sayYes(); await w.drain()
  assert.equal((await w.row(jobId)).answer, 'final true false')
  assert.deepEqual(w.drifted, [])
})

test('switched off since then: nothing is looked up in that tool', { skip }, async () => {
  const b = box(99)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'end'), b)
  await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.equal(b.seen.length, 1)
  await t.q(`INSERT INTO "CoworkerSwitch" VALUES ('firm-a','tool','box','admin',now())`)
  w.s.clock.ms += 60_001
  await w.gate.lookAgain()
  assert.equal(b.seen.length, 1)
  await t.q(`DELETE FROM "CoworkerSwitch"`)
  w.s.clock.ms += 600_001
  await w.gate.lookAgain()
  assert.equal(b.seen.length, 2, 'and once it is on again the next look is made')
})

test('cut off while the job itself was doing it: looked up too', { skip }, async () => {
  const b = box(1)
  const w = await world((h) => (h.turn === 1 ? [['box.post', { text: 'hi' }]] : 'end'), b)
  const { jobId } = await w.job()
  // As a crash leaves it: written down as running, and nobody is working on it any more.
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","createdAt","startedAt") VALUES ('cut-'||$1,'firm-a',$1,'t1c0','box','post','C','{"text":"hi"}'::jsonb,repeat('0',64),'Post','running','r',now(),to_timestamp($2::float8 / 1000))`, jobId, w.s.clock.ms)
  await w.drain()
  assert.equal((await action(jobId)).status, 'unsure')
  w.s.clock.ms += 10
  assert.equal(await w.gate.lookAgain(), 1)
  assert.deepEqual([(await action(jobId)).status, b.posted()], ['done', 0])
})

test('news is not the person speaking: when the talk is shortened, only the person’s words are kept word for word', { skip }, async () => {
  const b = box(2)
  let n = 0
  const w = await world(async (h) => {
    if (h.coworker === 'aside') return 'x'
    // Counted here: a shortened talk has fewer turns in it.
    n += 1
    if (n === 1) return [['box.post', { text: 'hi' }]]
    if (n === 2) { w.s.clock.ms += 61_000; assert.equal(await w.gate.lookAgain(), 1); assert.ok((await say(t.db, asha, jobId, 'Use the blue paper.', new Date(w.s.clock.ms))).ok); return [['odd.look', {}]] }
    return n < 20 && !/was folded to save room/.test(h.all) ? [['long.text', { n }]] : 'end'
  }, b, { contextTokens: 14_000, more: () => [b.tool, { id: 'long', name: 'Long', actions: { text: defineAction({ risk: 'R', args: z.strictObject({ n: z.number() }), summary: () => 'long', run: async (a: { n: number }) => ({ result: { text: `word${a.n} `.repeat(1800) }, label: 'public', outsideText: false }) }) } }] })
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, (await w.row(jobId)).statusReason], ['done', null])
  const folded = w.heard.map((h) => /What the person wrote, word for word, newest last:[^]*/.exec(h.all)?.[0] ?? '').find((x) => x.includes('blue paper'))
  assert.ok(folded, 'the talk was shortened')
  assert.doesNotMatch(folded.split('\n\nCarry on from here.')[0]!, /Forge looked again/)
})
