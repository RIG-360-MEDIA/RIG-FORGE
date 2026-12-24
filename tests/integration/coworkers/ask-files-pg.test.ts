// files.ask on a real Postgres, with the real gate, the real document box and the real model door. Only the model is a script.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { PDFDocument, StandardFonts } from 'pdf-lib'

import { Desk } from '../../../lib/coworkers/desk'
import { upload } from '../../../lib/coworkers/files'
import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, type ModelAsk } from '../../../lib/coworkers/model-door'
import { Office } from '../../../lib/coworkers/office'
import { mayUse } from '../../../lib/coworkers/people'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { oddResult, freshDatabase, keys, skip, type TestDb } from './harness'

const root = process.cwd()
let t: TestDb
let gate: Gate
let registry: ToolRegistry
const asha = { orgId: 'firm-a', userId: 'asha' }
const zoya = { orgId: 'firm-b', userId: 'zoya' }
const asked: Array<{ model: string; ask: ModelAsk }> = []
let answer: (ask: ModelAsk) => string = () => '{"answers":[]}'

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
  const door = new ModelDoor({ db: t.db, keys, call: async (m, ask) => { asked.push({ model: m.id, ask }); return { text: ask.messages[0]!.text.startsWith('You check facts') ? '{"wrong":[]}' : answer(ask), toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } } })
  registry = new ToolRegistry(fileTools({ db: t.db, office, ask: (c, key, a) => door.ask(issueTicket({ orgId: c.orgId, userId: c.userId, projectId: c.projectId, coworkerId: c.coworkerId, jobId: c.jobId }, 'model-door', keys, Date.now()), key, a, undefined, c.signal) }))
  gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, stillHere: async () => true })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','own','o','o','http://x',true,true,true,60000,4000,0,0,'{tools}',true),('*','away','a','a','https://x.example',false,true,true,60000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) await t.close() })

const begin = async (who: typeof asha, files: Array<[string, Uint8Array | string]>, modelId = 'own') => {
  const ids: string[] = []
  for (const [name, bytes] of files) { const r = await upload(t.db, who, name, Buffer.from(bytes as string)); assert.ok(r.ok, JSON.stringify(r)); ids.push(r.file.id) }
  const r = await new Desk({ db: t.db }).start(who, { goal: 'Look it up', coworkerId: 'w05', modelId, files: ids })
  assert.ok(r.ok, JSON.stringify(r))
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, r.id)
  return r.id
}
let n = 0
const ask = (who: typeof asha, jobId: string, files: string[], questions: Array<{ ask: string; words: string[] }>, requestKey = `k${n++}`) => gate.request({ ticket: issueTicket({ ...who, projectId: null, coworkerId: 'w05', jobId }, 'gate', keys, Date.now()), requestKey, tool: 'files', action: 'ask', args: { files, questions } })
const book = async (pages: number, facts: Record<number, string>): Promise<Uint8Array> => {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= pages; i++) {
    const p = d.addPage([600, 800])
    if (facts[i] === '') continue
    for (let k = 0; k < 20; k++) p.drawText(`Clause ${i}.${k} The contractor keeps the site clean and safe on every working day.`, { x: 40, y: 740 - k * 24, size: 11, font })
    if (facts[i]) p.drawText(facts[i]!, { x: 40, y: 200, size: 11, font })
  }
  return d.save()
}
type Result = { answers: Array<{ n: number; answer: string; quote: string; file: string; place: string }>; notFound: Array<{ n: number; near: string[] }>; unread: Array<{ file: string; why: string }>; next: string }
const line = (a: object): string => JSON.stringify({ answers: [a] })

test('a real 90 page PDF and a picture: the fact with its page, what could not be read, and no file text in the record of the job', { skip }, async () => {
  const job = await begin(asha, [['Tender.pdf', await book(90, { 73: 'Earnest money of Rs 4,50,000 shall be paid by bank guarantee.', 80: '' })], ['site.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('X')])]])
  answer = (a) => { const label = /\[(P\d+)\][^[]*Earnest money of/.exec(a.messages[1]!.text)?.[1]; return label ? line({ q: 1, part: label, answer: 'Rs 4.5 lakh, by bank guarantee', quote: 'Earnest money of Rs 4,50,000 shall be paid by bank guarantee' }) : line({ q: 1, answer: null }) }
  asked.length = 0
  const [long] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerFile" WHERE "jobId" = $1 AND "no" = 1`, job)
  const a = await ask(asha, job, ['f1', 'f2', long!.id], [{ ask: 'How much is the EMD?', words: ['earnest money', 'bid security'] }])
  assert.equal(a.status, 'done', JSON.stringify(a))
  const r = (a as { result: Result }).result
  assert.deepEqual(r.answers.map((x) => [x.answer, x.file, x.place]), [['Rs 4.5 lakh, by bank guarantee', 'f1 Tender.pdf', 'page 73']])
  assert.deepEqual(r.unread, [{ file: 'f2 site.png', why: 'a-picture-has-no-text' }, { file: 'f1 Tender.pdf', why: 'these pages are pictures without words: 80' }])
  assert.match(r.next, /page behind each fact/)
  assert.equal(asked[0]!.ask.messages[1]!.text.split('Clause 1.0 ').length, 2, 'one file under two names is read once')
  assert.ok(asked.every((x) => x.ask.tools!.length === 0 && x.model === 'own'))
  const record = await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "jobId" = $1`, job)
  assert.ok(!record.some((x) => x.summary.includes('4,50,000')), 'the record holds no text of the file')
})

test('after a crash in the middle the same step asks nothing twice and says the same', { skip }, async () => {
  const job = await begin(asha, [['Tender.pdf', await book(40, { 30: 'The work shall be finished within 18 months.' })]])
  answer = (a) => { const label = /\[(P\d+)\][^[]*finished within/.exec(a.messages[1]!.text)?.[1]; return label ? line({ q: 1, part: label, answer: '18 months', quote: 'The work shall be finished within 18 months' }) : '{"answers":[]}' }
  const q = [{ ask: 'In how many months is the work finished?', words: [] }]
  // As if the worker had died before it could keep the result: the same action runs again.
  const again = () => registry.find('files', 'ask')!.run({ files: ['f1'], questions: q }, { ...asha, projectId: null, coworkerId: 'w05', jobId: job, actionId: 'one-action', idempotencyKey: 'x', signal: AbortSignal.timeout(60_000) })
  const first = await again()
  assert.equal((first.result as Result).answers[0]!.place, 'page 30')
  asked.length = 0
  assert.deepEqual(await again(), first)
  assert.equal(asked.length, 0, 'the answers of the reader were kept')
})

test('files of another firm or job are out of reach, and a model outside never sees them', { skip }, async () => {
  const mine = await begin(asha, [['a.txt', 'The fee is 12 lakh rupees in all.']])
  const theirs = await begin(zoya, [])
  asked.length = 0
  const q = [{ ask: 'What is the fee?', words: [] }]
  const [row] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerFile" WHERE "jobId" = $1`, mine)
  for (const f of ['f1', row!.id]) assert.match(JSON.stringify(await ask(zoya, theirs, [f], q)), /no-such-file/)
  // With a file it is private from the start, so another model does it than the one outside that was picked.
  const picked = await begin(asha, [['a.txt', 'The fee is 12 lakh rupees in all.']], 'away')
  assert.equal((await t.q<{ modelId: string }>(`SELECT "modelId" FROM "CoworkerJob" WHERE "id" = $1`, picked))[0]!.modelId, 'own')
  // And were it to stand there all the same, the door does not let the words out.
  await t.q(`UPDATE "CoworkerJob" SET "modelId" = 'away' WHERE "id" = $1`, picked)
  assert.match(JSON.stringify(await ask(asha, picked, ['f1'], q)), /private-content/)
  assert.equal(asked.length, 0)
})

test('nine files, eleven questions, no question and an empty file are refused in plain words', { skip }, async () => {
  const job = await begin(asha, [['a.txt', '   \n  ']])
  const q = { ask: 'What is the fee?', words: [] }
  assert.equal((await ask(asha, job, Array.from({ length: 9 }, (_, i) => `f${i}`), [q])).status, 'refused')
  assert.equal((await ask(asha, job, ['f1'], Array.from({ length: 11 }, () => q))).status, 'refused')
  assert.equal((await ask(asha, job, ['f1'], [])).status, 'refused')
  assert.match(JSON.stringify(await ask(asha, job, ['f1'], [q])), /no-words-in-this-file/)
})
