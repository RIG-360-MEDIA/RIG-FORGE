// Another model in the middle of a job (M09), and a job whose model may not go on (M05): on a real Postgres, with the real
// runner, engine, gate and model door. Judged by what each pretend model was given to read.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { FOLD_RULES } from '../../../lib/coworkers/fold'
import { ModelAdmin } from '../../../lib/coworkers/model-admin'
import { ModelChanges } from '../../../lib/coworkers/model-change'
import { ModelFault, type ModelCaller } from '../../../lib/coworkers/model-door'
import { bell } from '../../../lib/coworkers/notify'
import { Runner } from '../../../lib/coworkers/runner'
import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { keys, skip, type TestDb } from './harness'
import { addModel, asha, boss, clean, jobRow, modelsWorld, must, notes, ravi, zoya } from './models-world'
import { makeWorld, type WorldOptions } from './world'

let t: TestDb
before(async () => { if (!skip) t = await modelsWorld() })
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) await clean(t) })

interface Asked { model: string; fold: boolean; turn: number; text: string; last: string; words: number; tools: number; thoughts: string[]; coworker: string }
type Out = string | Array<[string, unknown]>
const FILLER = 'The plinth beam at grid B4 was cast and cured, and the site engineer signed the pour card for it. '
const ACCOUNT = '## What was asked\n- the site report\n## Done so far\n- read the pages\n## Decided\n- nothing\n## Facts to keep\n- the plinth beam at B4 is cast\n## Not checked\n- nothing\n## Still open\n- write the report'
/** Reads a long page: about `n` words. */
const long: ToolDef = { id: 'long', name: 'Long', actions: { read: defineAction({ risk: 'R', args: z.object({ n: z.number(), page: z.number() }).strict(), summary: (a) => `Read page ${a.page}`, run: async (a) => ({ result: { page: a.page, text: FILLER.repeat(Math.ceil(a.n / 19)) }, label: 'work', outsideText: false }) }) } }

async function world(script: (a: Asked) => Out | Promise<Out>, o: WorldOptions = {}) {
  const asked: Asked[] = []
  const call: ModelCaller = async (m, ask) => {
    const texts = ask.messages.map((x) => x.text)
    const a: Asked = {
      model: m.id, fold: texts[0] === FOLD_RULES, turn: ask.messages.filter((x) => x.role === 'assistant').length + 1, text: texts.join('\n'), last: texts.at(-1)!, words: Math.ceil(texts.join('').length / 4), tools: (ask.tools ?? []).length,
      thoughts: ask.messages.flatMap((x) => (x.role === 'assistant' && x.thought ? [x.thought] : [])), coworker: /I am (\S+)/.exec(texts[0]!)?.[1] ?? 'aside',
    }
    asked.push(a)
    const out = a.fold ? ACCOUNT : await script(a)
    const base = { tokensIn: a.words, tokensOut: 5, thought: `thought of ${m.id}` }
    return typeof out === 'string' ? { ...base, text: out, toolCalls: [], finish: 'stop' } : { ...base, text: '', finish: 'tool-calls', toolCalls: out.map(([name, args], i) => ({ id: `c${asked.length}-${i}`, name: name.replace('.', '__'), args: JSON.stringify(args) })) }
  }
  const w = await makeWorld(t, () => 'unused', { call, more: () => [long], ...o })
  await t.q(`DELETE FROM "CoworkerModel"`) // only the ones a test names
  const changes = new ModelChanges({ db: t.db, now: () => w.s.clock.ms })
  const job = async (model: string, goal = 'Write the site report'): Promise<string> => {
    const j = await w.job(goal)
    await t.q(`UPDATE "CoworkerJob" SET "modelId" = $2, "modelBy" = 'job' WHERE "id" = $1`, j.jobId, model)
    return j.jobId
  }
  const change = async (id: string, model: string) => must(await changes.ask(asha, id, model))
  const by = (): string[] => asked.map((a) => `${a.fold ? 'fold:' : ''}${a.model}`)
  const good = (): void => { assert.deepEqual(w.faults, []); assert.deepEqual(w.drifted, []) }
  const wishes = (id: string): Promise<Array<{ state: string; modelId: string; requestKey: string | null; why: string | null }>> => t.q(`SELECT * FROM "CoworkerModelChange" WHERE "jobId" = $1 ORDER BY "at","id"`, id)
  return { ...w, asked, changes, job, change, by, good, wishes }
}
const open = (n: number): Out => [['web.open', { url: `https://site.example/${n}` }]]

test('the new model does everything from the next step on, nothing is done twice, and a second run changes at the same place', { skip }, async () => {
  let id = ''
  const w = await world(async (a) => {
    if (a.turn === 2) await w.change(id, 'swift') // pressed while the model is thinking
    return a.turn <= 3 ? open(a.turn) : a.turn === 4 ? [['mail.send', { to: 'asha@firm.example', text: 'report' }]] : 'All sent.'
  })
  await addModel(t, 'atlas')
  await addModel(t, 'swift')
  id = await w.job('atlas')
  await w.drain()
  assert.deepEqual(w.by(), ['atlas', 'atlas', 'swift', 'swift'])
  assert.equal(w.s.world.effects.filter((e) => e.tool === 'web.open').length, 3, 'each page is opened once')
  const at = await jobRow(t, id)
  assert.deepEqual([at.modelId, at.modelBy, at.status, at.statusReason], ['swift', 'change', 'waiting', 'needs-a-yes'], 'the card stays')
  assert.deepEqual(w.asked[2]!.thoughts, [], 'what one model thought is not given to another')
  // The yes starts the job again from its beginning: the stored answers and the change stand where they stood.
  await w.sayYes()
  await w.drain()
  // Its own closing check may ask once more. What was answered before is not asked again.
  assert.deepEqual([w.by().slice(0, 4), [...new Set(w.by().slice(4))]], [['atlas', 'atlas', 'swift', 'swift'], ['swift']])
  assert.equal((await jobRow(t, id)).answer, 'All sent.')
  assert.deepEqual((await w.wishes(id)).map((x) => [x.state, x.modelId, x.requestKey]), [['counts', 'swift', 't3']])
  assert.equal((await w.s.records('firm-a')).filter((r) => r.event === 'model-changed-in-job').length, 1)
  w.good()
})

test('to a model that reads less: the one before makes the talk short, the new one never gets more than it can read', { skip }, async () => {
  let id = ''
  const w = await world(async (a) => {
    if (a.model === 'house' && a.turn === 8) await w.change(id, 'little')
    return a.turn <= 8 && a.model === 'house' ? [['long.read', { n: 7000, page: a.turn }]] : 'The report.'
  }, { contextTokens: 100_000 })
  await addModel(t, 'house', { inside: true, reads: 200_000 })
  await addModel(t, 'little', { inside: true, reads: 16_000 })
  id = await w.job('house')
  await w.drain()
  assert.deepEqual(w.by().slice(0, 10), [...Array.from({ length: 8 }, () => 'house'), 'fold:house', 'little'], JSON.stringify(await notes(t, id)))
  assert.ok(w.asked[7]!.words > 16_000, `it was too long for the new one: ${w.asked[7]!.words}`)
  for (const a of w.asked.filter((x) => x.model === 'little')) assert.ok(a.words < 16_000, String(a.words))
  assert.match(w.asked.at(-1)!.text, /plinth beam at B4 is cast/, 'the account is in it')
  assert.match(w.asked.at(-1)!.text, /Write the site report/)
  const [j] = await t.q<{ status: string }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id)
  assert.equal(j!.status, 'done')
  w.good()
  // Written to again: the whole talk runs from the start, and nothing is asked a second time.
  must(await say(t.db, asha, id, 'Thanks, and now shorter', new Date(w.s.clock.ms)))
  const before2 = w.asked.length
  await w.drain()
  assert.deepEqual([...new Set(w.by().slice(before2))], ['little'])
  assert.ok(w.asked.length - before2 <= 2)
  w.good()
})

test('the machine dies while the talk is made shorter: the next run goes on at the same place', { skip }, async () => {
  let id = ''
  let dead = 1
  const w = await world(async (a) => {
    if (a.model === 'house' && a.turn === 4) await w.change(id, 'little')
    return a.turn <= 4 && a.model === 'house' ? [['long.read', { n: 7000, page: a.turn }]] : 'The report.'
  })
  await addModel(t, 'house', { inside: true, reads: 100_000 })
  await addModel(t, 'little', { inside: true, reads: 16_000 })
  id = await w.job('house')
  const real = w.door['cfg'].call
  w.door['cfg'].call = async (m, ask, signal) => { if (ask.messages[0]!.text === FOLD_RULES && dead-- > 0) throw new ModelFault('away', 'gone'); return real(m, ask, signal) }
  // The one before does not answer, so the new one makes the account. Nothing is lost and nothing is asked twice.
  await w.drain()
  assert.deepEqual(w.by(), ['house', 'house', 'house', 'house', 'fold:little', 'little'])
  assert.equal((await jobRow(t, id)).status, 'done')
  // Both away: the job waits, and starts again at the very same change.
  await clean(t)
  w.asked.length = 0
  dead = 2
  await addModel(t, 'house', { inside: true, reads: 100_000 })
  await addModel(t, 'little', { inside: true, reads: 16_000 })
  id = await w.job('house')
  await w.drain()
  assert.equal((await jobRow(t, id)).statusReason, 'waiting-for-model')
  // A model that did not answer rests for ten minutes. After that the one before is asked first again.
  w.s.clock.ms += 11 * 60_000
  await w.drain()
  assert.deepEqual(w.by(), ['house', 'house', 'house', 'house', 'fold:house', 'little'])
  assert.deepEqual((await w.wishes(id)).map((x) => x.state), ['counts'])
  w.good()
})

test('it cannot fit: the change is refused in words and the job stays with the model it had, also on a second run', { skip }, async () => {
  let id = ''
  const w = await world(async (a) => { if (a.turn === 2) await w.change(id, 'little'); return a.turn <= 2 ? open(a.turn) : a.turn === 3 ? [['mail.send', { to: 'asha@firm.example', text: 'report' }]] : 'Done.' })
  await addModel(t, 'house', { inside: true, reads: 100_000 })
  await addModel(t, 'little', { inside: true, reads: 16_000 })
  id = await w.job('house', `Write the site report from this: ${FILLER.repeat(700)}`)
  await w.drain()
  assert.deepEqual([...new Set(w.by())], ['house'])
  assert.deepEqual((await w.wishes(id)).map((x) => [x.state, x.why]), [['refused', 'too-little-room']])
  assert.equal((await jobRow(t, id)).modelId, 'house')
  assert.deepEqual((await notes(t, id)).filter((n) => /cannot take over/.test(n)), ['Little cannot take over: this talk is too long for it, also when it is made shorter. The job goes on with the model it had.'])
  await w.sayYes()
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
  assert.equal((await notes(t, id)).filter((n) => /cannot take over/.test(n)).length, 1, 'said once')
  w.good()
})

test('private content arrives while an outside model works: it never reads a word of it, and the person is offered another', { skip }, async () => {
  const w = await world((a) => (a.turn === 1 ? [['mail.read', { id: '7' }]] : 'The fee is known.'), { notify: () => {} })
  await addModel(t, 'atlas')
  await addModel(t, 'house', { inside: true, reads: 60_000 })
  const id = await w.job('atlas')
  await w.drain()
  assert.deepEqual(w.by(), ['atlas'])
  assert.ok(!w.asked.some((a) => a.text.includes('12 lakh')))
  const at = await jobRow(t, id)
  assert.deepEqual([at.status, at.statusReason, at.label], ['waiting', 'needs-other-model', 2])
  assert.deepEqual(await notes(t, id), ['This job holds private content now, and Atlas is outside our office. So the job stopped before Atlas could read it. Choose another model to go on, for example House.'])
  assert.deepEqual((await t.q<{ stands: unknown }>(`SELECT "stands" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.stands, { why: 'model', no: 'private-content' })
  // It stays there, however often the workers look, and an outside model is refused with the reason.
  await w.drain()
  assert.deepEqual(await w.changes.ask(asha, id, 'atlas'), { ok: false, why: 'private-content' })
  assert.equal(w.asked.length, 1)
  await w.change(id, 'house')
  await w.drain()
  assert.deepEqual(w.by(), ['atlas', 'house'])
  assert.equal((await jobRow(t, id)).answer, 'The fee is known.')
  assert.equal(w.s.world.runs, 0)
  w.good()
})

test('outside before, and the talk is long and private now: the new model inside makes it short, never the one outside', { skip }, async () => {
  const w = await world((a) => (a.turn <= 3 ? [['long.read', { n: 7000, page: a.turn }]] : a.turn === 4 && a.model === 'atlas' ? [['mail.read', { id: '7' }]] : 'Done.'))
  await addModel(t, 'atlas', { reads: 200_000 })
  await addModel(t, 'little', { inside: true, reads: 16_000 })
  const id = await w.job('atlas')
  await w.drain()
  assert.equal((await jobRow(t, id)).statusReason, 'needs-other-model')
  await w.change(id, 'little')
  await w.drain()
  // How often the small one has to make it short depends on how long our own rules are. Who does it does not.
  assert.deepEqual([w.by().slice(0, 5), [...new Set(w.by().slice(5).map((x) => x.replace('fold:', '')))]], [['atlas', 'atlas', 'atlas', 'atlas', 'fold:little'], ['little']])
  assert.ok(!w.asked.filter((a) => a.model === 'atlas').some((a) => a.text.includes('12 lakh')))
  assert.equal((await jobRow(t, id)).status, 'done')
  w.good()
})

test('an admin stops the model in the middle: the job stands still, says so once, and goes on when it is started again', { skip }, async () => {
  const admin = new ModelAdmin({ db: t.db, now: () => w.s.clock.ms })
  const w = await world(async (a) => { if (a.turn === 1) must(await admin.turn(boss, 'atlas', false)); return a.turn === 1 ? open(1) : 'Done.' })
  await addModel(t, 'atlas')
  const id = await w.job('atlas')
  await w.drain()
  assert.deepEqual([(await jobRow(t, id)).status, (await notes(t, id))], ['waiting', ['Atlas cannot go on with this job. It was stopped by an admin. No other model may do this job. An admin has to allow one.']])
  // The person writes meanwhile: it looks again and answers, because nothing changed.
  must(await say(t.db, asha, id, 'Hello?', new Date(w.s.clock.ms)))
  await w.drain()
  assert.equal((await notes(t, id)).length, 2)
  must(await admin.turn(boss, 'atlas', true))
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done')
  w.good()
})

test('an identity document is read by no model: the job ends, nothing is offered', { skip }, async () => {
  const w = await world(() => 'x')
  await addModel(t, 'house', { inside: true })
  const id = await w.job('house')
  await t.q(`UPDATE "CoworkerJob" SET "label" = 3 WHERE "id" = $1`, id)
  await w.drain()
  assert.deepEqual([(await jobRow(t, id)).status, w.asked.length], ['failed', 0])
  assert.deepEqual(await w.changes.ask(asha, id, 'house'), { ok: false, why: 'identity-content' })
})

test('before the job began it simply starts with the other one; waiting for a machine that is off, it goes on at once', { skip }, async () => {
  const w = await world((a) => (a.turn === 1 ? open(1) : 'Done.'))
  await addModel(t, 'house', { inside: true })
  await addModel(t, 'atlas')
  const first = await w.job('house')
  assert.equal((await w.change(first, 'atlas')).from, 'now')
  assert.equal((await w.change(first, 'atlas')).from, 'same')
  await w.drain()
  assert.deepEqual(w.by(), ['atlas', 'atlas'])
  assert.deepEqual(await w.wishes(first), [])
  // Nothing remembered is given to this one, so it is not private and may go to a model outside.
  const memory = (on: boolean) => t.q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","memoryOn") VALUES ('firm-a','asha',$1::boolean) ON CONFLICT ("organizationId","userId") DO UPDATE SET "memoryOn" = $1::boolean`, on)
  await memory(false)
  const second = await w.job('house')
  const real = w.door['cfg'].call
  w.door['cfg'].call = async (m, ask, signal) => { if (m.id === 'house') throw new ModelFault('away', 'off'); return real(m, ask, signal) }
  await w.drain()
  assert.equal((await jobRow(t, second)).statusReason, 'waiting-for-model')
  assert.equal((await w.change(second, 'auto')).modelId, 'atlas')
  await w.drain()
  assert.equal((await jobRow(t, second)).status, 'done')
  // One that was told what the person did before is private from then on: it waits for our own machine.
  await memory(true)
  const third = await w.job('house')
  await w.drain()
  assert.match((await t.q<{ remembered: string }>(`SELECT "remembered" FROM "CoworkerJob" WHERE "id" = $1`, third))[0]!.remembered, /Write the site report/)
  assert.deepEqual(await w.changes.ask(asha, third, 'atlas'), { ok: false, why: 'private-content' })
  assert.equal((await w.change(third, 'auto')).modelId, 'house')
  w.good()
})

test('who may change what: only the person of the job, only to a model that may do it; pressed twice at once, one change', { skip }, async () => {
  const w = await world((a) => (a.turn === 1 ? [['mail.send', { to: 'asha@firm.example', text: 'x' }]] : 'Done.'))
  for (const id of ['atlas', 'swift', 'cedar']) await addModel(t, id)
  await addModel(t, 'talker', { marks: ['chat'] })
  await addModel(t, 'theirs', { org: 'firm-b' })
  await addModel(t, 'gone', { on: false })
  const id = await w.job('atlas')
  await w.drain()
  for (const who of [ravi, zoya, boss]) assert.deepEqual(await w.changes.ask(who, id, 'swift'), { ok: false, why: 'no-such-job' })
  assert.deepEqual(await w.changes.ask(asha, id, 'theirs'), { ok: false, why: 'no-such-model' })
  assert.deepEqual(await w.changes.ask(asha, id, 'gone'), { ok: false, why: 'model-not-available' })
  assert.deepEqual(await w.changes.ask(asha, id, 'talker'), { ok: false, why: 'not-tested-for-tools' })
  await Promise.all(['swift', 'cedar', 'swift', 'cedar', 'swift'].map((m) => w.changes.ask(asha, id, m)))
  const all = await w.wishes(id)
  assert.equal(all.filter((x) => x.state === 'asked').length, 1)
  const last = all.find((x) => x.state === 'asked')!.modelId
  await w.sayYes()
  await w.drain()
  assert.deepEqual([w.by()[0], ...new Set(w.by().slice(1))], ['atlas', last])
  // Back to the one it has: the open wish is gone.
  await w.change(id, 'atlas')
  assert.equal((await w.change(id, last)).from, 'same')
  assert.equal((await w.wishes(id)).filter((x) => x.state === 'asked').length, 0)
  w.good()
})

test('it was allowed when it was pressed, and is not any more when the step comes: the job goes on as before and says why', { skip }, async () => {
  let id = ''
  const w = await world(async (a) => {
    if (a.turn === 1) { await w.change(id, 'atlas'); return [['mail.read', { id: '7' }]] }
    return 'Done.'
  })
  await addModel(t, 'house', { inside: true })
  await addModel(t, 'atlas')
  id = await w.job('house')
  await w.drain()
  assert.deepEqual(w.by(), ['house', 'house'])
  assert.deepEqual((await w.wishes(id)).map((x) => [x.state, x.why]), [['refused', 'private-content']])
  assert.deepEqual(await notes(t, id), ['The job did not change to Atlas. It is outside our office and this job holds private content.'])
  w.good()
})

test('helpers change too, the ones at work and the ones that start later; one that may not keeps its own', { skip }, async () => {
  let id = ''
  const w = await world(async (a) => {
    if (a.coworker === 'w03') {
      if (a.turn === 1) return [['team.ask', { coworker: 'w04', task: 'part one', want: 'x', why: 'much-reading' }]]
      return a.turn === 2 ? [['team.ask', { coworker: 'w05', task: 'part two', want: 'x', why: 'much-reading' }]] : 'All done.'
    }
    if (a.coworker === 'w04' && a.turn === 1) { await w.change(id, 'swift'); return open(4) }
    return 'found'
  })
  await addModel(t, 'atlas')
  await addModel(t, 'swift')
  id = await w.job('atlas')
  await w.drain()
  assert.equal((await jobRow(t, id)).status, 'done', JSON.stringify([w.faults, await notes(t, id)]))
  assert.deepEqual(w.asked.map((a) => `${a.coworker}:${a.model}`), ['w03:atlas', 'w04:atlas', 'w04:swift', 'w03:swift', 'w05:swift', 'w03:swift'])
  w.good()
})

test('the bell rings when a job stands still, and only for its person', { skip }, async () => {
  const w = await world(() => [['mail.read', { id: '7' }]])
  await addModel(t, 'atlas')
  const id = await w.job('atlas')
  const loud = new Runner({ db: t.db, gate: w.gate, door: w.door, keys, coworker: w.main['cfg'].coworker, now: () => w.s.clock.ms, notify: bell, name: 'loud' })
  w.s.clock.ms += 5 * 60_000
  await w.drain(loud)
  assert.deepEqual(await t.q(`SELECT "userId","title","linkTo" FROM "Notification"`), [{ userId: 'asha', title: (await t.q<{ title: string }>(`SELECT "title" FROM "Notification"`))[0]!.title, linkTo: `/dashboard/coworkers?job=${id}` }])
  assert.match((await t.q<{ title: string }>(`SELECT "title" FROM "Notification"`))[0]!.title, /cannot go on without you/)
})
