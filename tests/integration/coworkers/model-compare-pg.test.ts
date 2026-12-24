// One question to two models (M12) and the models that help at the side (M11), with the real worker on a real Postgres.
import { addModel, asha, boss, clean, modelsWorld, must, ravi, zoya } from './models-world'
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { COMPARER, Compares } from '../../../lib/coworkers/compare'
import { costOfJob } from '../../../lib/coworkers/costs'
import { Desk } from '../../../lib/coworkers/desk'
import { ModelDoor, type ModelAsk, type ModelCaller } from '../../../lib/coworkers/model-door'
import { MoneyPage } from '../../../lib/coworkers/money-page'
import { sideModel, SideSettings, speechOn } from '../../../lib/coworkers/side-models'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { keys, setup, skip, type TestDb } from './harness'
import { wholeWorker } from './whole-worker'

let t: TestDb
before(async () => {
  if (skip) return
  // Forge's own tables: the whole worker looks there who still works in the firm.
  t = await modelsWorld({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now()),('firm-c','C','c',now())`)
  for (const [who, role] of [[asha, 'EMPLOYEE'], [ravi, 'EMPLOYEE'], [boss, 'ADMIN'], [zoya, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,initcap($1),$3,'x',$4::"Role",now())`, who.userId, who.orgId, `${who.userId}@forge.test`, role)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  await clean(t)
  await t.q(`DELETE FROM "CoworkerCompare"`)
  await t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',1000000000)`)
})

interface Seen { model: string; tools: string[]; text: string }
/** The whole worker as it runs, with a pretend model service. */
function worker(say: (model: string, turn: number) => string | Array<[string, unknown]>) {
  const seen: Seen[] = []
  const call: ModelCaller = async (m, ask) => {
    seen.push({ model: m.id, tools: (ask.tools ?? []).map((x) => x.name), text: ask.messages.map((x) => x.text).join('\n') })
    const out = say(m.id, ask.messages.filter((x) => x.role === 'assistant').length + 1)
    const base = { tokensIn: 100, tokensOut: 1000 }
    return typeof out === 'string' ? { ...base, text: out, toolCalls: [], finish: 'stop' } : { ...base, text: '', finish: 'tool-calls', toolCalls: out.map(([name, args], i) => ({ id: `c${seen.length}-${i}`, name, args: JSON.stringify(args) })) }
  }
  return { seen, ...wholeWorker(t.db, call) }
}
const compares = (): Compares => new Compares({ db: t.db })

test('both get the same question and only tools that read; the answers stand side by side; the pick is counted for the admin', { skip }, async () => {
  await addModel(t, 'atlas', { price: 1000, out: 1_000_000 })
  await addModel(t, 'house', { inside: true })
  const w = worker((m, turn) => (m === 'atlas' && turn === 1 ? [['math__sum', { sums: ['2+3'] }]] : `Dear neighbour, from ${m}.`))
  const id = must(await compares().ask(asha, { question: 'Draft a short letter about noise at the site', left: 'atlas', right: 'house' })).id
  assert.deepEqual([(await compares().view(asha, id))!.left.state, await compares().pick(asha, id, 'left')], ['working', { ok: false, why: 'not-finished' }])
  await w.drain()
  assert.deepEqual(w.errors, [])
  const v = (await compares().view(asha, id))!
  assert.deepEqual([v.left.answer, v.right.answer], ['Dear neighbour, from atlas.', 'Dear neighbour, from house.'], JSON.stringify(v))
  assert.ok(v.left.rupees > 0 && v.right.rupees === 0)
  assert.ok(w.seen.every((s) => s.text.includes('Draft a short letter about noise')))
  const tools = [...new Set(w.seen.flatMap((s) => s.tools))]
  assert.ok(tools.includes('web__search') || tools.includes('tools__open'), tools.join())
  // `web__ask` only asks its own reader about public pages.
  assert.ok(!tools.some((x) => x !== 'web__ask' && /send|submit|move|delete|set|write|ask|word|save/.test(x)), tools.join())

  // Not in the list of jobs, and nobody else sees it.
  assert.deepEqual(await new Desk({ db: t.db }).jobs(asha), [])
  for (const who of [ravi, boss, zoya]) assert.deepEqual([await compares().view(who, id), await compares().pick(who, id, 'left'), (await compares().list(who)).length], [null, { ok: false, why: 'not-found' }, 0])
  must(await compares().pick(asha, id, 'right'))
  must(await compares().pick(asha, id, 'left'))
  assert.equal(await compares().counts(asha), null)
  assert.deepEqual(await compares().counts(boss), [{ a: { id: 'atlas', name: 'Atlas', won: 1 }, b: { id: 'house', name: 'House', won: 0 }, same: 0 }])
  assert.deepEqual(await compares().counts(zoya), [])
  // Turned round it is the same pair.
  const back = must(await compares().ask(ravi, { question: 'And a shorter one', left: 'house', right: 'atlas' })).id
  await w.drain()
  must(await compares().pick(ravi, back, 'left'))
  assert.deepEqual(await compares().counts(boss), [{ a: { id: 'atlas', name: 'Atlas', won: 1 }, b: { id: 'house', name: 'House', won: 1 }, same: 0 }])
  const [j] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "coworkerId" = $1 AND "modelId" = 'atlas' LIMIT 1`, COMPARER)
  assert.ok((await t.db.tx((q) => costOfJob(q, 'firm-a', j!.id))).all.rupees > 0, 'it counts as cost like all work')
  // A talk that is deleted takes the question with it.
  await t.q(`DELETE FROM "CoworkerJob" WHERE "id" = $1`, j!.id)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerCompare" WHERE $1 IN ("leftJob","rightJob")`, j!.id)).length, 0)
})

test('it can change nothing: a tool that is not for reading is refused, even when a model names it', { skip }, async () => {
  await addModel(t, 'atlas')
  await addModel(t, 'house', { inside: true })
  const w = worker((_m, turn) => (turn === 1 ? [['mail__send', { to: 'x@y.example', subject: 's', text: 't' }], ['docs__word', { title: 'x', text: 'y' }], ['team__ask', { coworker: 'w03', task: 'x', want: 'y', why: 'much-reading' }]] : 'Only words.'))
  const id = must(await compares().ask(asha, { question: 'Write to the neighbour', left: 'atlas', right: 'house' })).id
  await w.drain()
  assert.equal((await compares().view(asha, id))!.left.answer, 'Only words.')
  assert.deepEqual(await t.q(`SELECT "tool","action" FROM "CoworkerAction" WHERE "status" IN ('done','waiting','approved')`), [])
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`)).length, 0)
  // Also straight at the gate, as if the engine had let it through.
  const [j] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "coworkerId" = $1 LIMIT 1`, COMPARER)
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, j!.id)
  const gate = w.crew.workers[0]!['cfg'].gate
  for (const [tool, action, args] of [['mail', 'send', { to: 'x@y.example', subject: 's', text: 't' }], ['tasks', 'create', { project: 'p1', title: 'x' }], ['memory', 'remember', { text: 'x' }]] as const) {
    const said = await gate.request({ ticket: issueTicket({ orgId: 'firm-a', userId: 'asha', projectId: null, coworkerId: COMPARER, jobId: j!.id }, 'gate', keys, Date.now()), requestKey: `t9-${tool}`, tool, action, args })
    assert.equal(said.status, 'refused', `${tool}.${action}`)
  }
})

test('the same rules as for a job: private words only to models inside, limits hold, two at once', { skip }, async () => {
  await addModel(t, 'atlas', { out: 1_000_000 })
  await addModel(t, 'house', { inside: true })
  await addModel(t, 'second', { inside: true })
  assert.deepEqual(await compares().ask(asha, { question: 'The fee is 12 lakh. Is that much?', left: 'house', right: 'atlas' }), { ok: false, why: 'private-content', modelId: 'atlas', words: 'It is outside our office and this job holds private content.' })
  assert.deepEqual(await compares().ask(asha, { question: 'x', left: 'house', right: 'house' }), { ok: false, why: 'same-model' })
  assert.deepEqual(await compares().ask(asha, { question: ' ', left: 'house', right: 'atlas' }), { ok: false, why: 'empty' })
  assert.deepEqual(await compares().ask(asha, { question: 'x', left: 'house', right: 'nobody' }), { ok: false, why: 'no-such-model', modelId: 'nobody' })
  const many = await Promise.all(Array.from({ length: 5 }, () => compares().ask(asha, { question: 'Is 12 lakh much?', left: 'house', right: 'second' })))
  assert.deepEqual(many.map((x) => (x.ok ? 'ok' : x.why)).sort(), ['ok', 'ok', 'too-many-open', 'too-many-open', 'too-many-open'])
  for (const m of many) if (m.ok) assert.equal(await compares().stop(asha, m.id), true)
  assert.equal(await compares().stop(ravi, (many.find((m) => m.ok) as { id: string }).id), false)
  // No money for the outside one: that side says so, the other one answers.
  must(await new MoneyPage({ db: t.db }).set(boss, { scope: 'firm', rupees: 0 }))
  const w = worker(() => 'An answer.')
  const id = must(await compares().ask(asha, { question: 'What is a plinth?', left: 'house', right: 'atlas' })).id
  await w.drain()
  const v = (await compares().view(asha, id))!
  assert.deepEqual([v.left.state, v.right.state, v.right.words], ['done', 'stopped', 'No answer: the money for outside models is used up.'])
  assert.equal((await compares().pick(asha, id, 'left')).ok, false, 'one answer is no comparison')
  assert.equal((await t.q(`SELECT 1 FROM "Notification"`)).length, 0)
})

// --- models that help at the side -----------------------------------------------------------------------------------

const PICTURE = { type: 'image/png' as const, data: 'iVBORw0KGgo=' }
async function door() {
  const s = await setup(t)
  const got: string[] = []
  const d = new ModelDoor({ db: t.db, keys, now: () => s.clock.ms, call: async (m) => { got.push(m.id); return { text: 'ok', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } } })
  let n = 0
  const ask = async (model: string, label: number, over: Partial<ModelAsk>, orgId = 'firm-a'): Promise<string> => {
    const j = await s.job({ orgId })
    await t.q(`UPDATE "CoworkerJob" SET "modelId" = $2, "label" = $3::smallint WHERE "id" = $1`, j.jobId, model, label)
    const r = await d.ask(issueTicket(j, 'model-door', keys, s.clock.ms), `k${n++}`, { messages: [{ role: 'user', text: 'look' }], maxOutput: 100, ...over })
    return r.ok ? r.modelId : r.why
  }
  return { ask, got, at: () => new Date(s.clock.ms) }
}
const settings = (): SideSettings => new SideSettings({ db: t.db })
const see: Partial<ModelAsk> = { messages: [{ role: 'user', text: 'what is on it?', image: PICTURE }] }

test('without a setting our own machines do it, whatever model the job has; a setting counts for its own kind only', { skip }, async () => {
  await addModel(t, 'atlas', { marks: ['chat', 'tools', 'pictures'] })
  await addModel(t, 'house', { inside: true })
  await addModel(t, 'eyes', { inside: true, marks: ['chat', 'pictures'] })
  await addModel(t, 'sharp', { inside: true, marks: ['chat', 'pictures'] })
  const d = await door()
  assert.deepEqual([await d.ask('atlas', 1, see), await d.ask('atlas', 1, { side: 'tricks' }), await d.ask('atlas', 1, { side: 'meaning' })].map((x) => x === 'atlas'), [false, false, false], JSON.stringify(d.got))
  assert.equal(await d.ask('house', 1, { side: 'tricks' }), 'house', 'the job’s own model when it is one of ours')
  must(await settings().set(boss, 'pictures', 'sharp'))
  assert.equal(await d.ask('house', 2, see), 'sharp')
  assert.equal(await d.ask('house', 1, { side: 'tricks' }), 'house')
  must(await settings().set(boss, 'tricks', 'atlas'))
  assert.equal(await d.ask('house', 1, { side: 'tricks' }), 'atlas', 'allowed for work content')
  assert.equal(await d.ask('house', 2, { side: 'tricks' }), 'house', 'never for private content')
  assert.equal(await d.ask('house', 3, { side: 'tricks' }), 'identity-content')
  assert.equal(await d.ask('house', 1, { side: 'tricks' }, 'firm-c'), 'house', 'another firm has its own settings')
  must(await settings().set(boss, 'pictures', null))
  assert.notEqual(await d.ask('house', 1, see), 'house')
})

test('pictures never go outside, speech is ours only, the look for tricks cannot be switched off', { skip }, async () => {
  await addModel(t, 'atlas', { marks: ['chat', 'tools', 'pictures'] })
  await addModel(t, 'house', { inside: true })
  const no = async (side: Parameters<SideSettings['set']>[1], id: string | null, who = boss) => { const r = await settings().set(who, side, id); return r.ok ? 'ok' : r.why }
  assert.equal(await no('pictures', 'atlas'), 'private-content')
  assert.equal(await no('pictures', 'house'), 'no-model-for-pictures')
  assert.equal(await no('speech', 'house'), 'no-such-model')
  assert.equal(await no('tricks', 'off'), 'must-stay-on')
  assert.equal(await no('meaning', 'off', asha), 'not-allowed')
  const d = await door()
  assert.equal(await d.ask('atlas', 0, see), 'no-model-for-pictures')
  // Written into the table by hand it still does not count.
  await t.q(`INSERT INTO "CoworkerModelChoice" ("organizationId","userId","target","modelId","setBy","setAt") VALUES ('firm-a','*','side:pictures','atlas','x',now()),('firm-a','*','side:tricks','off','x',now())`)
  assert.equal(await d.ask('atlas', 0, see), 'no-model-for-pictures')
  assert.equal(await d.ask('atlas', 0, { side: 'tricks' }), 'house')
  must(await settings().set(boss, 'meaning', 'off'))
  must(await settings().set(boss, 'pictures', 'off'))
  must(await settings().set(boss, 'speech', 'off'))
  assert.deepEqual([await d.ask('house', 1, { side: 'meaning' }), await d.ask('house', 1, see)], ['side-off', 'side-off'])
  assert.deepEqual(await t.db.tx(async (q) => [await speechOn(q, 'firm-a'), await speechOn(q, 'firm-b')]), [false, true])
  assert.deepEqual((await settings().list(boss))!.map((s) => [s.side, s.now, s.canBeOff, s.ready]), [['pictures', 'Switched off', true, true], ['speech', 'Switched off', true, true], ['meaning', 'Switched off', true, false], ['tricks', 'House', false, false]])
  assert.equal(await settings().list(asha), null)
  assert.ok(!(await settings().list(boss))![0]!.options.some((o) => !o.inside), 'an outside model is not offered for pictures')
})

test('our own machine that is off now is passed over for one that is on, never for one outside', { skip }, async () => {
  await addModel(t, 'atlas')
  await addModel(t, 'dawn', { inside: true, settings: { hours: { from: '18:07', to: '08:55' } } })
  const pick = (own: string | null) => t.db.tx((q) => sideModel(q, asha, 'tricks', { label: 'work', own, now: new Date('2026-12-23T06:30:00Z') }))
  assert.deepEqual(await pick('atlas'), { modelId: 'dawn' })
  await addModel(t, 'house', { inside: true })
  assert.deepEqual(await pick('atlas'), { modelId: 'house' })
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "isPrivate"`)
  assert.deepEqual(await pick('atlas'), { no: 'no-side-model' })
})
