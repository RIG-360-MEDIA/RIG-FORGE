// The firm's own check, when something must be right: the job waits for the reader, what is wrong goes back to the coworker
// once and never in circles, checks can be for one project or client, and the reader compares with the job's other papers.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { HELD_AT_MOST_MS } from '../../../lib/coworkers/check-things'
import { FirmChecks, type CheckText } from '../../../lib/coworkers/firm-checks'
import { LookOver } from '../../../lib/coworkers/look-over'
import { ModelDoor, type ModelAsk } from '../../../lib/coworkers/model-door'
import { keys, skip } from './harness'
import { must } from './models-world'
import { routeWorld, whoIs, type Routes, type User } from './route-world'
import { makeWorld, type Heard } from './world'

let r: Routes
before(async () => {
  if (skip) return
  r = await routeWorld()
  for (const [id, org] of [['c1', 'firm-a'], ['c2', 'firm-a'], ['cz', 'firm-b']]) await r.t.q(`INSERT INTO "Client" ("id","organizationId","name","updatedAt") VALUES ($1,$2,'Client ' || $1,now())`, id, org)
  for (const [p, c] of [['p1', 'c1'], ['p2', 'c2'], ['pz', 'cz']]) await r.t.q(`UPDATE "Project" SET "clientId" = $2 WHERE "id" = $1`, p, c)
})
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerFirmCheck', 'CoworkerModelCall', 'CoworkerAction', 'CoworkerBudget', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const LONG = 'The bank guarantee has a margin of fifty metres of paper around it, and this sentence only makes the answer long enough to be read by the reader of the firm. '.repeat(2)
const EMD: CheckText = { name: 'EMD', kinds: ['answer'], onlyFor: null, level: 'critical', text: 'The EMD amount must be stated.' }
const on = async (c: CheckText = EMD): Promise<string> => must(await new FirmChecks({ db: r.t.db, now: () => Date.parse('2026-12-01T00:00:00Z') }).add(whoIs('boss'), c)).id

/** `answers`: what the coworker writes, one after the other. `reads`: what the reader says to a text. */
async function world(answers: string[], reads: (text: string, ask: ModelAsk) => string = (x) => JSON.stringify({ checks: [/EMD Rs/.test(x) ? { n: 1, is: 'fits' } : { n: 1, is: 'missing', what: 'EMD amount' }] }), checks = true) {
  const heard: Heard[] = []
  const asked: ModelAsk[] = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Bid'; heard.push(h); return answers[heard.length - 1] ?? 'Nothing more to say.' }, { checks })
  const now = () => w.s.clock.ms
  const door = new ModelDoor({ db: r.t.db, keys, now, call: async (_m, ask) => { asked.push(ask); return { text: reads(/<data>([^]*?)<\/data>/.exec(ask.messages[1]!.text)![1]!, ask), toolCalls: [], finish: 'stop', tokensIn: 10, tokensOut: 5 } } })
  const looker = new LookOver({ db: r.t.db, door, keys, office: { open: async () => { throw new Error('no box here') } } as never, now, stillHere: async () => true })
  const read = async (): Promise<number> => { let n = 0; while (await looker.runOne()) n += 1; w.s.clock.ms += 1; return n }
  const said = async (id: string) => (await r.t.q<{ role: string; text: string }>(`SELECT * FROM "CoworkerMessage" WHERE "jobId" = $1 ORDER BY "seq"`, id)).filter((m) => m.role !== 'person')
  return { ...w, heard, asked, read, said, looker }
}

test('what must be right and is not goes back once with the rule; then the job is done, right or not', { skip }, async () => {
  await on()
  const w = await world([`बोली तैयार है। ${LONG}`, `Still without it. ${LONG}`, 'never'])
  const { jobId } = await w.job('Write the bid')
  await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, (await w.row(jobId)).statusReason], ['waiting', 'being-checked'])
  assert.equal(await w.read(), 1)
  assert.equal((await w.row(jobId)).status, 'queued')
  await w.drain()
  const j = await w.row(jobId)
  assert.equal(j.status, 'done')
  assert.match(j.answer ?? '', /^Still without it/)
  assert.equal(w.heard.length, 2)
  assert.match(w.heard[1]!.all, /something that must be right in this firm\.[^]*In your answer, EMD: The EMD amount must be stated\.\n<data>\nNot found: EMD amount/)
  assert.equal(await w.read(), 1, 'the new answer is read as well, for the person')
  await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, w.heard.length], ['done', 2], 'never in circles')
  assert.deepEqual((await w.said(jobId)).map((m) => m.role), ['coworker', 'news', 'coworker'])
})

test('only what must be right sends the work back; what is merely good to have is shown to the person', { skip }, async () => {
  await on(); await on({ ...EMD, name: 'Greeting', level: 'high', text: 'The answer should greet the reader.' })
  const no = (ask: ModelAsk, name: string): number => Number(new RegExp(`(\\d+)\\. ${name}`).exec(ask.messages.map((m) => m.text).join('\n'))![1])
  const w = await world([`EMD Rs 2,00,000. ${LONG}`], (_x, ask) => JSON.stringify({ checks: [{ n: no(ask, 'EMD'), is: 'fits' }, { n: no(ask, 'Greeting'), is: 'missing', what: 'a greeting' }] }))
  const { jobId } = await w.job('Write the bid')
  await w.drain()
  assert.equal(await w.read(), 1); await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, w.heard.length, (await w.said(jobId)).map((m) => m.role)], ['done', 1, ['coworker']])
  const [look] = await r.t.q<{ result: { checks: Array<{ name: string; state: string }> } }>(`SELECT "result" FROM "CoworkerLookOver" WHERE "jobId" = $1`, jobId)
  assert.deepEqual(look!.result.checks.map((c) => `${c.name}: ${c.state}`).sort(), ['EMD: fits', 'Greeting: missing'])
})

test('when all fits the job ends with the same answer, said once, and the coworker is not asked again', { skip }, async () => {
  await on()
  const w = await world([`EMD Rs 2,00,000. ${LONG}`])
  const { jobId } = await w.job('Write the bid')
  await w.drain()
  assert.equal((await w.row(jobId)).statusReason, 'being-checked')
  assert.equal(await w.read(), 1); await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, w.heard.length, (await w.said(jobId)).length], ['done', 1, 1])
  assert.match((await w.row(jobId)).answer ?? '', /^EMD Rs 2,00,000/)
  assert.equal(await w.read(), 0)
})

test('a check that need not be right, a short answer, or no reader at work holds nothing', { skip }, async () => {
  await on({ ...EMD, level: 'high' })
  const w = await world([LONG])
  const a = await w.job(); await w.drain()
  assert.equal((await w.row(a.jobId)).status, 'done')
  await r.t.q(`DELETE FROM "CoworkerFirmCheck"`); await on()
  const short = await world(['Done.'])
  const b = await short.job(); await short.drain()
  assert.equal((await short.row(b.jobId)).status, 'done')
  const off = await world([LONG], undefined, false)
  const c = await off.job(); await off.drain()
  assert.equal((await off.row(c.jobId)).status, 'done')
})

test('a reader that does not come keeps the job at most a quarter of an hour; one that cannot read lets it go', { skip }, async () => {
  await on()
  const w = await world([LONG])
  const { jobId } = await w.job(); await w.drain()
  w.s.clock.ms += HELD_AT_MOST_MS - 60_000
  assert.equal(await w.main.wakeLost('firm-a'), 0)
  w.s.clock.ms += 120_000
  assert.equal(await w.main.wakeLost('firm-a'), 1)
  await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, w.heard.length], ['done', 1])
  await r.t.q(`DELETE FROM "CoworkerJob"`)
  const poor = await world([LONG])
  const two = await poor.job(); await poor.drain()
  await r.t.q(`UPDATE "CoworkerModel" SET "outMicros" = 1000000 WHERE "id" = 'qwen'`) // no limit set: nothing may be spent
  assert.equal(await poor.read(), 1)
  assert.equal(poor.asked.length, 0)
  await r.t.q(`UPDATE "CoworkerModel" SET "outMicros" = 0 WHERE "id" = 'qwen'`)
  await poor.drain()
  assert.deepEqual([(await poor.row(two.jobId)).status, poor.heard.length], ['done', 1])
})

test('the person writes while it is read: their words come first, and the answer to them is read before the end', { skip }, async () => {
  await on()
  const w = await world([LONG, `Shorter now, as you wish. ${LONG}`, `EMD Rs 5. ${LONG}`])
  const { jobId } = await w.job(); await w.drain()
  assert.ok((await say(r.t.db, whoIs('asha'), jobId, 'छोटा करो', new Date(w.s.clock.ms))).ok)
  assert.equal((await w.row(jobId)).status, 'queued')
  await w.drain()
  assert.equal((await w.row(jobId)).statusReason, 'being-checked')
  await w.read(); await w.drain()
  assert.deepEqual([(await w.row(jobId)).status, w.heard.length], ['done', 3])
})

const job = async (project: string | null, u: User = 'asha', org = 'firm-a'): Promise<string> => {
  const id = randomUUID()
  await r.t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","projectId","label","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,'w05','Write the bid','done','qwen',$4,2,now() + interval '1 hour',now() + interval '1 hour',now() + interval '9 days')`, id, org, u, project)
  return id
}
const file = async (jobId: string, no: number, name: string, text: string, source = 'coworker', type = 'docx') => r.t.q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","name","type","size","sha256","bytes","createdAt","no","text") VALUES (gen_random_uuid()::text,'firm-a','asha',$1,$2,$3,$4,3,'x','x'::bytea,now() + interval '1 hour',$5::int,$6)`, jobId, source, name, type, no, text)
const soon = async (w: Awaited<ReturnType<typeof world>>): Promise<number> => { w.s.clock.ms = Date.now() + 2 * 3_600_000; return w.read() }

test('a check for one project or client is used only there; its name is shown only to who works there', { skip }, async () => {
  const add = (u: User, more: object) => r.post(u, 'firm-checks', { what: 'add', check: { ...EMD, kinds: ['word'], ...more } })
  await r.ok(add('boss', { name: 'For p1', projectId: 'p1' }))
  await r.ok(add('boss', { name: 'For c2', clientId: 'c2' }))
  await r.ok(add('boss', { name: 'For all' }))
  for (const [u, more, why] of [['asha', { projectId: 'p2' }, 'no-such-project'], ['asha', { clientId: 'c2' }, 'no-such-client'], ['boss', { projectId: 'pz' }, 'no-such-project'], ['boss', { clientId: 'cz' }, 'no-such-client'], ['boss', { projectId: 'p1', clientId: 'c1' }, 'project-or-client']] as const) await r.no(add(u, more), 409, why)
  const list = async (u: User) => r.ok<{ checks: Array<{ name: string; onlyIn: string | null }>; clients: Array<{ id: string }> }>(r.get(u, 'firm-checks'))
  assert.deepEqual((await list('asha')).checks.map((c) => [c.name, c.onlyIn]), [['For p1', 'School p1'], ['For all', null]])
  assert.deepEqual((await list('ravi')).checks.map((c) => [c.name, c.onlyIn]), [['For c2', 'Client c2'], ['For all', null]])
  assert.deepEqual([(await list('asha')).clients.map((c) => c.id), (await list('boss')).clients.map((c) => c.id), (await list('zoya')).checks], [['c1'], ['c1', 'c2'], []])
  const w = await world([])
  for (const [p, names] of [['p1', ['For p1', 'For all']], ['p2', ['For c2', 'For all']], [null, ['For all']]] as const) {
    w.asked.length = 0
    const id = await job(p); await file(id, 1, 'Bid.docx', 'A bid without the amount.')
    assert.equal(await soon(w), 1)
    const text = w.asked[0]!.messages[1]!.text
    assert.deepEqual(['For p1', 'For c2', 'For all'].filter((n) => text.includes(n)), names)
  }
})

test('the reader compares with the other papers of this job only, and quotes both sides; made-up words are no fault', { skip }, async () => {
  await on({ ...EMD, name: 'Validity', kinds: ['word'], text: 'The validity must agree with the tender.' })
  const tender = '[page 1]\nTender for the ward\n\n[page 4]\nबोली १२० दिन तक मान्य रहेगी। Bids shall remain valid for 120 days.'
  let quote = 'Bids shall remain valid for 120 days'
  const w = await world([], () => JSON.stringify({ checks: [{ n: 1, is: 'fault', faults: [{ quote: 'valid for 60 days', paper: 1, paperQuote: quote, why: 'The tender asks for 120.' }] }] }))
  // So many that they would push the papers of this job out of the list.
  const other = await job('p1'); for (let i = 1; i <= 8; i++) await file(other, i, `Secret of another job ${i}.pdf`, 'other words', 'person', 'pdf'); await r.t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped' WHERE "id" = $1`, other)
  const id = await job('p1')
  await file(id, 1, 'Tender.pdf', 'an older one', 'person', 'pdf'); await file(id, 2, 'Tender.pdf', tender, 'person', 'pdf')
  await file(id, 3, 'Bid.docx', 'Our bid is valid for 60 days.')
  assert.equal(await soon(w), 1)
  const ask = JSON.stringify(w.asked[0])
  assert.match(ask, /Bids shall remain valid/)
  assert.doesNotMatch(ask, /Secret of another|other words|an older one/)
  const look = async (j: string) => (await r.ok<{ looks: Array<{ papers: string[]; ask: string | null; checks: Array<{ state: string; faults: Array<{ other?: { name: string; quote: string; place: string | null } }> }> }> }>(r.get('asha', `jobs/${j}/looks`))).looks[0]!
  const l = await look(id)
  assert.deepEqual([l.papers, l.checks[0]!.state, l.checks[0]!.faults[0]!.other], [['Tender.pdf'], 'faults', { name: 'Tender.pdf', quote, place: 'page 4' }])
  assert.match(l.ask ?? '', /compare with "Tender\.pdf", page 4/)
  quote = 'Bids shall remain valid for 300 days'
  const two = await job('p1'); await file(two, 1, 'Tender.pdf', tender, 'person', 'pdf'); await file(two, 2, 'Bid.docx', 'Our bid is valid for 60 days.')
  assert.equal(await soon(w), 1)
  assert.equal((await look(two)).checks[0]!.state, 'not-known')
})
