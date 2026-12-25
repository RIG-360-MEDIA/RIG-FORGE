// What the picker shows and why some models are grey (M03, M05), on a real Postgres. The reason must be the one the model
// door gives: every kind of content with every kind of model is asked at both.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { LABELS } from '../../../lib/coworkers/labels'
import { ModelChanges } from '../../../lib/coworkers/model-change'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import { ModelPicker, type PickAsk } from '../../../lib/coworkers/model-pick'
import { toModelName } from '../../../lib/coworkers/words'
import { MoneyPage } from '../../../lib/coworkers/money-page'
import { coworkerFor } from '../../../lib/coworkers/mates'
import type { Person } from '../../../lib/coworkers/passkeys'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { keys, setup, skip, type TestDb } from './harness'
import { addModel, asha, boss, clean, exam, modelsWorld, must, ravi, zoya } from './models-world'

let t: TestDb
const NOON = Date.parse('2026-12-23T06:30:00Z') // twelve in India
let ms = NOON
const now = (): number => ms
before(async () => { if (!skip) t = await modelsWorld() })
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { ms = NOON; if (!skip) await clean(t) })

const picker = (): ModelPicker => new ModelPicker({ db: t.db, now })
const view = async (who: Person, a: PickAsk) => { const v = await picker().view(who, a); assert.ok(v); return v }
const one = async (id: string, a: PickAsk = { coworkerId: 'w03' }, who = asha) => { const m = (await view(who, a)).models.find((x) => x.id === id); assert.ok(m, id); return m }
/** One of each kind. */
async function all(): Promise<void> {
  await addModel(t, 'house', { inside: true, marks: ['chat', 'tools', 'pictures', 'hindi'] })
  await addModel(t, 'clumsy', { inside: true })
  await exam(t, 'clumsy', 'browser', false)
  await addModel(t, 'plain', { inside: true, marks: ['chat'] })
  await addModel(t, 'atlas', { price: 5000 })
  await addModel(t, 'free', { work: false })
  await addModel(t, 'forms', { price: 9000 })
  await exam(t, 'forms', 'browser')
  await addModel(t, 'talker', { marks: ['chat'], price: 100 })
  await addModel(t, 'stopped')
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','tool','model:stopped','boss',now())`)
  await addModel(t, 'bosses')
  await t.q(`INSERT INTO "CoworkerModelUse" ("organizationId","modelId","workAllowed","roles","people","setBy","setAt") VALUES ('firm-a','bosses',true,'{ADMIN}','{}','boss',now())`)
}

test('grey in the picker is refused at the door, with the same reason, and the other way round: every content, every model, two people', { skip }, async () => {
  await all()
  await t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',1000000000000)`)
  const s = await setup(t)
  s.clock.ms = NOON
  const asked: string[] = []
  const door = new ModelDoor({ db: t.db, keys, now, call: async (m) => { asked.push(m.id); return { text: 'hi', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } } })
  const models = ['house', 'clumsy', 'plain', 'atlas', 'free', 'forms', 'talker', 'stopped', 'bosses']
  let seen = 0
  const reasons = new Set<string>()
  for (const who of [asha, boss]) for (const coworkerId of ['w03', 'w05', 'w02']) {
    const tools = (await t.db.tx((q) => coworkerFor(q, who, coworkerId)))!.tools.map((name) => ({ name: toModelName(name.replace('*', 'open')), description: 'x', parameters: { type: 'object' } }))
    for (const [label] of LABELS.entries()) {
      const j = await s.job({ userId: who.userId, coworkerId })
      await t.q(`UPDATE "CoworkerJob" SET "label" = $2::smallint WHERE "id" = $1`, j.jobId, label)
      const shown = (await view(who, { jobId: j.jobId })).models
      for (const id of models) {
        await t.q(`UPDATE "CoworkerJob" SET "modelId" = $2 WHERE "id" = $1`, j.jobId, id)
        const said = await door.ask(issueTicket(j, 'model-door', keys, now()), `k-${id}`, { messages: [{ role: 'user', text: 'hi' }], tools, maxOutput: 100 })
        const grey = shown.find((m) => m.id === id)!.no?.why ?? null
        assert.equal(grey, said.ok ? null : said.why, `${who.userId} ${coworkerId} ${LABELS[label]} ${id}`)
        // And a change in the middle gives the same answer again.
        const change = await new ModelChanges({ db: t.db, now }).ask(who, j.jobId, id)
        assert.equal(change.ok ? null : change.why, grey, `change: ${coworkerId} ${LABELS[label]} ${id}`)
        if (grey) reasons.add(grey)
        seen += 1
      }
    }
  }
  assert.equal(seen, 2 * 3 * 4 * 9)
  assert.deepEqual([...reasons].sort(), ['identity-content', 'not-for-you', 'not-tested-for-browser', 'not-tested-for-tools', 'private-content', 'switched-off', 'work-content-not-allowed'])
})

test('what is typed, a file or a private skill makes outside models grey before the job begins, and the start agrees', { skip }, async () => {
  await all()
  const inside = (v: Awaited<ReturnType<typeof view>>): string[] => v.models.filter((m) => m.no === null).map((m) => m.id).sort()
  assert.deepEqual(inside(await view(asha, { coworkerId: 'w03', goal: 'Sum up the news on cement' })), ['atlas', 'clumsy', 'forms', 'house'])
  for (const a of [{ goal: 'The fee is 12 lakh' }, { goal: 'शुल्क 12 लाख है' }, { goal: 'Write to asha@firm.example' }, { goal: 'Read this', files: true }]) {
    const v = await view(asha, { coworkerId: 'w03', ...a })
    assert.deepEqual(inside(v), ['clumsy', 'house'], a.goal)
    assert.equal(v.privateTalk, true)
    assert.equal(v.models.find((m) => m.id === 'atlas')!.no!.words, 'It is outside our office and this job holds private content.')
    assert.equal(v.auto!.modelId, 'clumsy')
    if (!('files' in a)) assert.equal(must(await new Desk({ db: t.db, now }).start(asha, { goal: a.goal, coworkerId: 'w03' })).ok, true)
  }
  assert.ok((await t.q<{ modelId: string }>(`SELECT "modelId" FROM "CoworkerJob"`)).every((j) => ['clumsy', 'house'].includes(j.modelId)))
})

test('only the person of a talk sees its picker; another firm’s models are never in it', { skip }, async () => {
  await all()
  await addModel(t, 'theirs', { org: 'firm-b' })
  const id = must(await new Desk({ db: t.db, now }).start(asha, { goal: 'Sum up the news', coworkerId: 'w03' })).id
  assert.ok(await picker().view(asha, { jobId: id }))
  for (const who of [ravi, boss, zoya]) assert.equal(await picker().view(who, { jobId: id }), null)
  assert.equal(await picker().view(asha, { coworkerId: 'nobody' }), null)
  // One that was chosen for a talk under way is shown as the one to come, until it is at work.
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, id)
  const before = await view(asha, { jobId: id })
  assert.equal(before.coming, null)
  must(await new ModelChanges({ db: t.db, now }).ask(asha, id, 'atlas'))
  const after = await view(asha, { jobId: id })
  assert.deepEqual([after.coming, after.now!.modelId], [{ modelId: 'atlas', name: 'Atlas' }, before.now!.modelId])
  must(await new ModelChanges({ db: t.db, now }).ask(asha, id, before.now!.modelId))
  assert.equal((await view(asha, { jobId: id })).coming, null, 'the old one again takes the wish back')
  assert.ok(!(await view(asha, { coworkerId: 'w03' })).models.some((m) => m.id === 'theirs'))
  assert.ok((await view(zoya, { coworkerId: 'w03' })).models.some((m) => m.id === 'theirs'))
})

test('labels come from what is known, never from the name', { skip }, async () => {
  await addModel(t, 'a', { name: 'Fast Best For Forms Stays In Our Office', price: 9000 })
  await addModel(t, 'b', { name: 'Slowpoke', price: 1000, marks: ['chat', 'tools', 'fast'] })
  await addModel(t, 'c', { name: 'Third', price: 5000, reads: 1_000_000 })
  await addModel(t, 'd', { name: 'Fourth', inside: true })
  await exam(t, 'c', 'browser')
  const labels = async (): Promise<Record<string, string[]>> => Object.fromEntries((await view(asha, { coworkerId: 'w03' })).models.map((m) => [m.id, m.labels]))
  assert.deepEqual(await labels(), { a: [], b: ['Fast', 'Cheapest outside'], c: ['Best for forms', 'For long papers'], d: ['Stays in our office'] })
  await exam(t, 'c', 'browser', false, '*', '2026-12-20T00:00:00Z')
  assert.deepEqual((await labels()).c, ['For long papers'], 'the newest exam counts')
  // A mark that only an exam may give counts for nothing when somebody writes it into the list.
  await t.q(`UPDATE "CoworkerModel" SET "marks" = '{chat,tools,browser}' WHERE "id" = 'a'`)
  assert.deepEqual([(await labels()).a, (await one('a')).marks.browser], [[], false])
  // One of ours may act before its exam, but nobody is told that it was tested.
  await addModel(t, 'ours', { inside: true })
  const ours = await one('ours', { coworkerId: 'w02' })
  assert.deepEqual([ours.no, ours.marks.browser, ours.marks.desktop], [null, false, false])
})

test('price, size and hours in plain words; a machine that is off now is not what Forge takes when another one is on', { skip }, async () => {
  await addModel(t, 'house', { inside: true, reads: 60_000 })
  await addModel(t, 'atlas', { price: 25_000, out: 100_000, reads: 1_000_000 })
  await addModel(t, 'unpriced')
  await addModel(t, 'night', { inside: true, settings: { hours: { from: '18:07', to: '08:55' } } })
  const h = await one('house')
  assert.deepEqual([h.price, h.reads, h.hours, h.estimate], ['Costs nothing extra', 'Reads about 90 pages at once', null, null])
  const a = await one('atlas')
  assert.deepEqual([a.price, a.reads], ['About ₹5 for a usual job', 'Reads about 1,550 pages at once'])
  assert.equal((await one('unpriced')).price, 'No price is entered')
  assert.deepEqual([(await one('night')).hours, (await one('night')).offNow], ['Off now, on from 6:07 pm to 8:55 am', true])
  assert.equal((await view(asha, { coworkerId: 'w03', goal: 'fee is 12 lakh' })).auto!.name, 'House')
  ms = Date.parse('2026-12-23T15:00:00Z')
  assert.deepEqual([(await one('night')).hours, (await one('night')).offNow], ['On now, until 8:55 am', false])
})

test('the estimate is a guess until there are jobs to go by; big ones say so; without money it says that', { skip }, async () => {
  await addModel(t, 'atlas', { price: 100_000, out: 500_000 })
  const est = async () => (await one('atlas')).estimate!
  assert.deepEqual([(await est()).words, (await est()).big], ['Your firm has not allowed any money for outside models yet.', false])
  must(await new MoneyPage({ db: t.db, now }).set(boss, { scope: 'firm', rupees: 5000 }))
  assert.deepEqual(await est(), { usual: 19, most: 62.5, words: 'A job like this may cost ₹19 to ₹63. That is a guess: there are no finished jobs to compare with yet.', big: false })
  // Ten finished jobs of this coworker, one of them with a helper; jobs of another coworker or firm do not count.
  const job = async (id: string, reads: number, o: { org?: string; coworker?: string; parent?: string } = {}): Promise<void> => {
    await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","parentJobId","goal","status","maxSteps","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,'asha',$3,$4,'x','done',5,now(),now(),now())`, id, o.org ?? 'firm-a', o.coworker ?? 'w03', o.parent ?? null)
    await t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","costMicros","tokensIn","tokensOut","createdAt") VALUES ($1,$2,$1,'asha','k','h','house','done',0,0,$3::int,0,now())`, id, o.org ?? 'firm-a', reads)
  }
  for (let i = 0; i < 10; i++) await job(`j${i}`, 1_000_000)
  await job('kid', 1_000_000, { parent: 'j0', coworker: 'w05' })
  await job('other', 90_000_000, { coworker: 'w05' })
  await job('theirs', 90_000_000, { org: 'firm-b' })
  const e = await est()
  assert.deepEqual([e.usual, e.big], [110, true])
  assert.equal(e.words, 'Jobs like this cost about ₹110 here.')
  must(await new MoneyPage({ db: t.db, now }).set(boss, { scope: 'user', person: 'asha', rupees: 80 }))
  assert.match((await est()).words, /only ₹80 is left. It would stand still on the way/)
})
