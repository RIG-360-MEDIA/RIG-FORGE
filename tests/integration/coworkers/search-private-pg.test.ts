// After something private was read, a search goes out by itself only when nothing of that stands in it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { knownHash, rememberKnown } from '../../../lib/coworkers/gate'
import { nothingPrivate, toLookUp } from '../../../lib/coworkers/search-private'
import { typedWords } from '../../../lib/coworkers/typed-words'
import { freshDatabase, setup, skip, type Setup, type TestDb } from './harness'

let t: TestDb
let s: Setup
before(async () => { if (skip) return; t = await freshDatabase(); s = await setup(t) })
after(async () => { if (!skip) await t.close() })

const GOAL = 'What does a new 24 m high office building in Gurugram need for its fire NOC?'
const NOTE = 'The client Kingfisher Towers pays late. Plot 4471 is his. Phone 98200 41234. The office uses Zorvex paint and likes short answers.'
let n = 0
/** A job that read a private note and a page from outside. */
async function job(o: { remembered?: string; page?: string; note?: string | null; goal?: string } = {}): Promise<Awaited<ReturnType<Setup['job']>>> {
  const j = await s.job()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working', "label" = 2, "sawOutsideText" = true, "goal" = $2, "remembered" = $3, "maxSteps" = 200 WHERE "id" = $1`, j.jobId, o.goal ?? GOAL, o.remembered ?? '')
  await t.db.tx((q) => rememberKnown(q, j.orgId, j.jobId, typedWords(GOAL)))
  const step = (tool: string, action: string, result: unknown): Promise<unknown> => t.q(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","result","createdAt","finishedAt") VALUES ($1,$2,$3,$1,$4,$5,'R','{}'::jsonb,repeat('a',64),'s','done',$6::jsonb,now(),now())`,
    `sp-${n += 1}`, j.orgId, j.jobId, tool, action, JSON.stringify(result))
  if (o.note !== null) await step('knowledge', 'search', { notes: [{ text: o.note ?? NOTE }] })
  if (o.page) await step('web', 'read', { text: o.page })
  return j
}
const free = async (j: { orgId: string; jobId: string }, ...words: string[]): Promise<boolean> => t.db.tx((q) => nothingPrivate(q, { organizationId: j.orgId, id: j.jobId }, words, knownHash))

test('ordinary research goes on: other words, sizes, years, and what the person typed', { skip }, async () => {
  const j = await job()
  for (const w of ['Haryana fire safety rules height threshold metres', 'Uttar Pradesh Fire and Emergency Services Rules 2024 applicability 15 metre certificate', 'fire NOC Gurugram fee 24 m office', 'plot area 10,000 sq ft fire NOC', 'दिल्ली में फायर एनओसी के लिए कागज़']) assert.equal(await free(j, w), true, w)
  assert.equal(await free(j, 'Which office gives a fire NOC in Noida?', 'How many days does it take?'), true, 'several questions at once')
})

test('nothing of what is private goes: names, figures, phone numbers, money, addresses', { skip }, async () => {
  const j = await job()
  for (const w of ['Kingfisher Towers fire NOC', 'kingfisher payment', 'KINGFISHER', 'zorvex paint fire rating', 'plot 4471 fire NOC', 'call 98200 41234', '9820041234', 'budget 12 lakh', '₹ 5000 fee', 'write to a@b.example', 'कीमत ४७१५'] ) assert.equal(await free(j, w), false, w)
  assert.equal(await free(j, 'fire NOC Gurugram', 'who is Kingfisher'), false, 'one of several is enough')
})

test('everyday words are private only as part of a name', { skip }, async () => {
  const j = await job({ note: 'Glass is ordered. Our supplier is Sharp Edge and the site is called Silver Oak.' })
  for (const [w, ok] of [['glass prices', true], ['sharp edge', false], ['silver paint', false], ['ordered supplier site', true]] as const) assert.equal(await free(j, w), ok, w)
})

test('a word that stands in a page the job read is known outside', { skip }, async () => {
  const j = await job({ page: 'Zorvex paint is sold in Pune. The kingfishers are birds.' })
  assert.equal(await free(j, 'zorvex paint price'), true)
  assert.equal(await free(j, 'kingfisher'), false, 'only as a whole word')
})

test('what the program cannot see it does not judge: then the person is asked', { skip }, async () => {
  assert.equal(await free(await job({ note: null }), 'fire rules'), false, 'nothing explains why it is private')
  const j = await job()
  await t.q(`UPDATE "CoworkerAction" SET "wipedAt" = now() WHERE "jobId" = $1`, j.jobId)
  assert.equal(await free(j, 'fire rules'), false, 'its text was taken away')
})

test('what was remembered counts, and so does what the person pasted', { skip }, async () => {
  const j = await job({ note: null, remembered: 'Works for Blauhaus Architects', goal: `${GOAL}\nFrom: Meghna Trellis\nthe tender opens soon` })
  assert.equal(await free(j, 'fire rules Gurugram'), true)
  assert.equal(await free(j, 'blauhaus projects'), false)
  assert.equal(await free(j, 'Meghna Trellis'), false)
})

test('a helper is measured with what the head read; another job is not', { skip }, async () => {
  const head = await job()
  const kid = await job({ note: null })
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, kid.jobId, head.jobId)
  assert.equal(await free(kid, 'kingfisher towers'), false)
  assert.equal(await free(kid, 'fire rules'), true)
  assert.equal(await free(await job({ note: 'Something about tiles' }), 'kingfisher'), true)
})

test('through the gate: the search runs and says why, a private one waits, an address nobody gave always waits', { skip }, async () => {
  const j = await job()
  const go = (key: string, action: string, args: unknown) => s.gate.request({ ticket: s.ticket(j), requestKey: key, tool: 'web', action, args })
  const ran = await go('k1', 'search', { words: 'Haryana fire rules height' })
  assert.equal(ran.status, 'done')
  assert.equal((await t.q<{ reason: string }>(`SELECT "reason" FROM "CoworkerAction" WHERE "jobId" = $1 AND "requestKey" = 'k1'`, j.jobId))[0]!.reason, 'nothing-private')
  assert.equal((await go('k2', 'search', { words: 'Kingfisher Towers dispute' })).status, 'waiting')
  assert.equal((await go('k3', 'open', { url: 'https://haryana.example/rules' })).status, 'waiting')
  await t.q(`UPDATE "CoworkerJob" SET "label" = 3 WHERE "id" = $1`, j.jobId)
  assert.notEqual((await go('k4', 'search', { words: 'Haryana fire rules' })).status, 'done', 'identity papers: never by itself')
})

test('what always waits, whatever was read', () => {
  assert.equal(toLookUp([]), null)
  assert.equal(toLookUp(['12']), null, 'only figures')
  assert.equal(toLookUp(['x'.repeat(401)]), null)
  assert.deepEqual(toLookUp(['fire NOC for 24 m, block 118, 2024']), { words: ['fire', 'noc', 'block'], figures: ['118'] })
  assert.deepEqual(toLookUp(['car HR26DK8337'])?.words, ['car', 'hr26dk8337'])
})
