// Files in a job (F13) on a real Postgres, with the real gate and the real document box. Only the model is a script.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { PDFDocument } from 'pdf-lib'

import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import { attach, download, keep, openFile, upload } from '../../../lib/coworkers/files'
import { Gate } from '../../../lib/coworkers/gate'
import { labelRank } from '../../../lib/coworkers/labels'
import { ModelDoor, type ModelReply } from '../../../lib/coworkers/model-door'
import { Office } from '../../../lib/coworkers/office'
import { defFor, mayAsk, mayUse, nameOf } from '../../../lib/coworkers/people'
import { Runner } from '../../../lib/coworkers/runner'
import { teamTool } from '../../../lib/coworkers/team'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { oddResult, freshDatabase, keys, skip, type TestDb } from './harness'

const root = process.cwd()
let t: TestDb
let desk: Desk
let gate: Gate
let registry: ToolRegistry
const asha = { orgId: 'firm-a', userId: 'asha' }
const ravi = { orgId: 'firm-a', userId: 'ravi' }
const zoya = { orgId: 'firm-b', userId: 'asha' } // the same user id in another firm, on purpose

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  desk = new Desk({ db: t.db })
  const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
  registry = new ToolRegistry([...fileTools({ db: t.db, office }), teamTool(t.db, mayAsk, Date.now, nameOf)])
  gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, stillHere: async () => true })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) await t.close() })

const put = async (who: typeof asha, name: string, text: string | Uint8Array): Promise<string> => {
  const r = await upload(t.db, who, name, Buffer.from(text as string))
  assert.ok(r.ok, JSON.stringify(r))
  return r.file.id
}
const begin = async (who: typeof asha, files: string[], coworkerId = 'w05', goal = 'do it') => {
  const r = await desk.start(who, { goal, coworkerId, modelId: 'qwen', files })
  assert.ok(r.ok, JSON.stringify(r))
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, r.id)
  return r.id
}
const reply = (text: string, call?: [string, unknown]): ModelReply => ({ text, finish: call ? 'tool-calls' : 'stop', tokensIn: 1, tokensOut: 1, toolCalls: call ? [{ id: 'x', name: call[0], args: JSON.stringify(call[1]) }] : [] })
let n = 0
const act = (who: typeof asha, jobId: string, what: string, args: unknown, requestKey = `k${n++}`) => {
  const [tool, action] = what.split('.') as [string, string]
  return gate.request({ ticket: issueTicket({ ...who, projectId: null, coworkerId: 'w05', jobId }, 'gate', keys, Date.now()), requestKey, tool, action, args })
}
const done = async (who: typeof asha, jobId: string, what: string, args: unknown, key?: string): Promise<never> => {
  const a = await act(who, jobId, what, args, key)
  assert.equal(a.status, 'done', `${what}: ${JSON.stringify(a)}`)
  return (a as { result: unknown }).result as never
}
const failed = async (who: typeof asha, jobId: string, what: string, args: unknown): Promise<string> => {
  const a = await act(who, jobId, what, args)
  assert.equal(a.status, 'failed', `${what}: ${JSON.stringify(a)}`)
  return JSON.stringify(a)
}

test('the whole way: attach, the head passes it on, a helper reads it and makes a Word file, the person downloads it', { skip }, async () => {
  const notes = await put(asha, 'site notes.txt', 'Plot P-412. Setback 3 m. Owner wants a garage.')
  const seen: string[] = []
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask) => {
    const goal = ask.messages[1]!.text
    const turn = ask.messages.filter((m) => m.role === 'assistant').length
    const last = ask.messages.filter((m) => !m.text.startsWith('Keep in mind.')).at(-1)!.text
    if (/head coworker/.test(ask.messages[0]!.text)) {
      if (turn === 0) { seen.push(goal); return reply('', ['team__ask', { coworker: 'w05', why: 'long-work', task: `Make a Word file from ${/^(\S+) "site notes.txt"/m.exec(goal)![1]}` }]) }
      return reply(`Made it. ${last.slice(0, 80)}`)
    }
    const id = /Word file from (\S+)/.exec(goal)![1]!
    if (turn === 0) return reply('', ['files__read', { file: id, from: 0 }])
    if (turn === 1) { seen.push(last); return reply('', ['docs__word', { name: 'Site report', title: 'Site report', letterhead: null, blocks: [{ kind: 'text', text: 'Plot P-412, setback 3 m' }] }]) }
    return reply('Site report.docx is ready')
  } })
  const runner = new Runner({ db: t.db, gate, door, keys, coworker: async (_o, id) => defFor(id, registry), onError: (_j, e) => { throw e } })
  const s = await desk.start(asha, { goal: 'Write this up', coworkerId: 'w01', modelId: 'qwen', files: [notes] })
  assert.ok(s.ok)
  for (let i = 0; i < 20 && (await runner.runOne()); i++);
  const j = (await desk.job(asha, s.id))!
  assert.equal(j.status, 'done', JSON.stringify(j, null, 1))
  assert.match(seen[0]!, /^Write this up\n\nAttached files \(id, name, bytes\):\n\S+ "site notes.txt" 46\n\n\(Written on /)
  assert.match(seen[1]!, /Setback 3 m/)
  assert.equal(j.goal, 'Write this up', 'the person sees only their own words')
  assert.deepEqual(j.files.map((f) => [f.source, f.name]), [['person', 'site notes.txt'], ['coworker', 'Site report.docx']])
  const got = await t.db.tx((q) => download(q, asha, j.files[1]!.id))
  assert.equal(got!.name, 'Site report.docx')
  assert.equal(got!.bytes.subarray(0, 2).toString(), 'PK')
  for (const other of [ravi, zoya]) assert.equal(await t.db.tx((q) => download(q, other, j.files[1]!.id)), null)
})

test('a file made again under the same name replaces the older one: both the coworker and the page are told which counts', { skip }, async () => {
  const job = await begin(asha, [await put(asha, 'Report.docx.txt', 'given')])
  const word = (text: string, name = 'Report') => ({ name, title: 'Report', letterhead: null, blocks: [{ kind: 'text', text }] })
  for (const text of ['one', 'two', 'three']) await done(asha, job, 'docs.word', word(text))
  await done(asha, job, 'docs.word', word('other', 'Letter'))
  type Row = { id: string; replacedBy: string | null }
  assert.deepEqual((await done(asha, job, 'files.list', {}) as Row[]).map((f) => [f.id, f.replacedBy]), [['f1', null], ['f2', 'f4'], ['f3', 'f4'], ['f4', null], ['f5', null]])
})

test('coworkers call files f1, f2 and so on: in order, never reused, and only inside their own job', { skip }, async () => {
  const [a, b] = [await put(asha, 'a.txt', 'first'), await put(asha, 'b.txt', 'second')]
  // The order the person chose, not the order they were sent up.
  const job = await begin(asha, [b, a])
  type Row = { id: string; name: string }
  assert.deepEqual((await done(asha, job, 'files.list', {}) as Row[]).map((f) => [f.id, f.name]), [['f1', 'b.txt'], ['f2', 'a.txt']])
  assert.equal((await done(asha, job, 'files.read', { file: 'f2', from: 0 }) as { text: string }).text, 'first')
  assert.equal((await done(asha, job, 'files.read', { file: ' F1 ', from: 0 }) as { text: string }).text, 'second')
  assert.equal((await done(asha, job, 'files.read', { file: a, from: 0 }) as { text: string }).text, 'first', 'the long name still works')
  const word = { name: 'x', title: 'x', letterhead: null, blocks: [{ kind: 'text', text: 'x' }] }
  const made = await Promise.all([1, 2, 3, 4].map(async () => (await done(asha, job, 'docs.word', word) as { file: string }).file))
  assert.deepEqual([...made].sort(), ['f3', 'f4', 'f5', 'f6'])
  for (const wrong of ['f0', 'f7', 'f99999999', 'f1x', 'f-1', '1']) assert.match(await failed(asha, job, 'files.read', { file: wrong, from: 0 }), /no-such-file/)
  const other = await begin(asha, [await put(asha, 'c.txt', 'third')])
  assert.equal((await done(asha, other, 'files.read', { file: 'f1', from: 0 }) as { text: string }).text, 'third')
  // A helper of the same job sees the same names.
  const helper = randomUUID()
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","parentJobId","goal","status","label","sawOutsideText","maxSteps","modelId","createdAt","updatedAt","deadlineAt") SELECT $1,"organizationId","userId","coworkerId","id","goal",'working',"label","sawOutsideText","maxSteps","modelId","createdAt","updatedAt","deadlineAt" FROM "CoworkerJob" WHERE "id" = $2`, helper, job)
  assert.equal((await done(asha, helper, 'files.read', { file: 'f2', from: 0 }) as { text: string }).text, 'first')
  assert.equal((await done(asha, helper, 'docs.word', word) as { file: string }).file, 'f7')
})

test('a file is out of reach for every other job, person and firm', { skip }, async () => {
  const mine = await put(asha, 'fee.txt', 'fee 12 lakh')
  for (const other of [ravi, zoya]) assert.deepEqual(await desk.start(other, { goal: 'x', coworkerId: 'w05', modelId: 'qwen', files: [mine] }), { ok: false, why: 'files-not-found' })
  assert.deepEqual(await t.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "userId" = 'ravi'`), [], 'no half-made job is left')
  const job = await begin(asha, [mine])
  assert.match(JSON.stringify(await done(asha, job, 'files.read', { file: mine, from: 0 })), /12 lakh/)
  const other = await begin(asha, [])
  assert.match(await failed(asha, other, 'files.read', { file: mine, from: 0 }), /no-such-file/)
  assert.match(await failed(ravi, await begin(ravi, []), 'files.read', { file: mine, from: 0 }), /no-such-file/)
  assert.match(await failed(zoya, await begin(zoya, []), 'docs.compare', { before: mine, after: mine }), /no-such-file/)
  assert.deepEqual(await done(asha, other, 'files.list', {}), [])
  const empty = await begin(asha, [])
  await done(asha, empty, 'files.list', {})
  const marks = await t.q<{ label: number; sawOutsideText: boolean }>(`SELECT "label", "sawOutsideText" FROM "CoworkerJob" WHERE "id" = $1`, empty)
  assert.deepEqual(marks.map((m) => [m.label <= labelRank('work'), m.sawOutsideText]), [[true, false]], 'an empty list holds nothing private, so a search after it asks for no yes')
  // Already in a job: it cannot be pulled into another one.
  assert.equal(await t.db.tx((q) => attach(q, asha, other, null, [mine])), false)
  assert.equal(await t.db.tx((q) => openFile(q, 'firm-b', job, mine)), null)
})

test('a message with a missing file is taken back whole; a good one reaches the coworker with its files', { skip }, async () => {
  const job = await begin(asha, [])
  const good = await put(asha, 'b.txt', 'b')
  assert.deepEqual(await say(t.db, asha, job, 'see this', new Date(), [good, 'nope']), { ok: false, why: 'files-not-found' })
  assert.deepEqual((await desk.job(asha, job))!.messages, [])
  assert.deepEqual(await say(t.db, asha, job, 'see this', new Date(), [good]), { ok: true, reopened: false })
  const j = (await desk.job(asha, job))!
  assert.equal(j.files[0]!.messageId, j.messages[0]!.id)
  const { hear } = await import('../../../lib/coworkers/chat')
  const first = await hear(t.db, 'firm-a', job, 1, null)
  assert.match(first[0]!.text + first[0]!.more, /^see this\n\nAttached files[\s\S]*"b.txt" 1$/)
  assert.deepEqual(await hear(t.db, 'firm-a', job, 1, null), first, 'read again after a restart: the same')
})

test('attached files make the job private, so only our own machines may read it', { skip }, async () => {
  const label = async (id: string) => (await t.q<{ label: number }>(`SELECT "label" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.label
  assert.equal(await label(await begin(asha, [])), 1)
  const job = await begin(asha, [await put(asha, 'c.txt', 'c')])
  assert.equal(await label(job), 2)
  const later = await begin(asha, [])
  await say(t.db, asha, later, 'here', new Date(), [await put(asha, 'd.txt', 'd')])
  assert.equal(await label(later), 2)
})

test('a repeated step gives back its first file; nothing is made twice or changed', { skip }, async () => {
  const job = await begin(asha, [])
  const args = { name: 'A', title: '', letterhead: null, blocks: [{ kind: 'text', text: 'a' }] }
  const one = await done(asha, job, 'docs.word', args, 'same')
  assert.deepEqual(await done(asha, job, 'docs.word', args, 'same'), one)
  const at = { ...asha, jobId: job, actionId: 'crashed-step' }
  const [a, b] = await Promise.all([keep(t.db, at, 'coworker', 'x', Buffer.from('1')), keep(t.db, at, 'coworker', 'x', Buffer.from('2'))])
  assert.ok(a.ok && b.ok && a.file.id === b.file.id)
  assert.equal((await done(asha, job, 'files.list', {}) as unknown[]).length, 2)
})

test('a long file is read in parts that join up exactly, and is opened only once', { skip }, async () => {
  const whole = Array.from({ length: 4000 }, (_x, i) => `line ${i} नमूना`).join('\n')
  const id = await put(asha, 'long.txt', whole)
  const job = await begin(asha, [id])
  let text = ''
  let parts = 0
  for (let from: number | null = 0; from !== null; parts++) {
    const r: { text: string; next: number | null; characters: number } = await done(asha, job, 'files.read', { file: id, from })
    assert.equal(r.characters, whole.length)
    text += r.text
    from = r.next
  }
  assert.equal(text, whole)
  assert.ok(parts > 4)
  assert.deepEqual(await done(asha, job, 'files.read', { file: id, from: 9_999_999 }), { name: 'long.txt', text: '', characters: whole.length, next: null })
})

test('every document tool works through the gate, and says plainly when it cannot', { skip }, async () => {
  const form = await PDFDocument.create()
  const page = form.addPage([400, 600])
  page.drawText('Form', { x: 50, y: 550 })
  form.getForm().createTextField('owner').addToPage(page, { x: 50, y: 500 })
  const f = await put(asha, 'form.pdf', await form.save())
  const note = await put(asha, 'n.txt', 'a\nb\nc')
  const later = await put(asha, 'm.txt', 'a\nx\nc')
  const job = await begin(asha, [f, note, later])
  const blocks = [{ kind: 'table', rows: [['a', 'b'], ['1', '2']] }]
  const doc = { name: 'D', title: 'T', letterhead: { top: 'Acme', bottom: '' }, blocks }
  const made = async (what: string, args: unknown): Promise<string> => (await done(asha, job, what, args) as { file: string }).file
  const p = await made('docs.pdf', doc)
  await made('docs.excel', { name: 'E', sheets: [{ name: 'S', rows: [['n'], [1], [{ formula: '=SUM(A2:A2)' }]] }] })
  await made('docs.slides', { name: 'S', title: 'T', slides: [{ title: 'one', points: ['x'], table: null, notes: '' }] })
  const joined = await made('pdf.merge', { files: [p, f], name: 'J' })
  assert.match(JSON.stringify(await done(asha, job, 'files.read', { file: joined, from: 0 })), /\[page 2\]\\nForm/)
  await made('pdf.pages', { file: joined, pages: [2], name: 'P' })
  await made('pdf.rotate', { file: joined, pages: null, turn: 90, name: 'R' })
  await made('pdf.mark', { file: joined, text: 'DRAFT', numbers: true, name: 'M' })
  const filled = await made('pdf.fill', { file: f, values: { owner: 'Leela' }, name: 'F' })
  assert.deepEqual(await done(asha, job, 'pdf.fields', { file: filled }), [{ name: 'owner', type: 'text', value: 'Leela' }])
  assert.deepEqual(await done(asha, job, 'docs.compare', { before: note, after: later }), { changes: [{ taken: 'b', line: 2 }, { put: 'x', line: 2 }], total: 2 })
  assert.match(await failed(asha, job, 'pdf.merge', { files: [p, note], name: 'x' }), /not-a-pdf/)
  assert.match(await failed(asha, job, 'pdf.pages', { file: p, pages: [9], name: 'x' }), /no-such-page/)
  assert.match(await failed(asha, job, 'docs.excel', { name: 'x', sheets: [{ name: 'S', rows: [[{ formula: '=WEBSERVICE("http://x")' }]] }] }), /formula-reaches-outside/)
  for (const bad of [{ ...doc, blocks: [{ kind: 'table', rows: [['a', 'b'], ['1']] }] }, { ...doc, blocks: [] }, { ...doc, extra: 1 }]) assert.equal((await act(asha, job, 'docs.word', bad)).status, 'refused')
})

test('a made file says what was found on reading it back, and spells names as the papers of the job do', { skip }, async () => {
  const brief = await put(asha, 'brief.txt', 'Owner: Leela Kothari, plot P-412.')
  const job = await begin(asha, [brief])
  await done(asha, job, 'files.read', { file: 'f1', from: 0 })
  type Made = { file: string; name: string; holds: string; faults: string[]; next?: string }
  const bad: Made = await done(asha, job, 'docs.word', { name: 'Offer', title: 'Offer', letterhead: null, blocks: [{ kind: 'heading', level: 1, text: 'Fees' }, { kind: 'heading', level: 1, text: 'Time' }, { kind: 'text', text: 'For Leela Kothri: TBD' }] })
  assert.match(bad.faults.join('\n'), /nothing under the heading "Fees"\nleft open: "[^"]*TBD"\n"Kothri" is spelled "Kothari"/)
  assert.match(bad.next!, /make the file again/)
  assert.match(bad.holds, /2 headings, 0 tables/)
  const good: Made = await done(asha, job, 'docs.excel', { name: 'Bill', sheets: [{ name: 'Bill', rows: [['Item', 'Amount'], ['A', 10], ['B', 20], ['Total', { formula: '=SUM(B2:B3)' }]] }] })
  assert.deepEqual([good.faults, good.next, good.holds], [[], undefined, '1 sheet: "Bill" 4 rows; 1 formula'])
  assert.match(JSON.stringify(await done(asha, job, 'files.read', { file: good.file, from: 0 })), /B4: 30 \(=SUM\(B2:B3\)\)/)
  // The same words of another person's job never come into it.
  const other = await begin(ravi, [])
  assert.deepEqual((await done(ravi, other, 'docs.word', { name: 'Offer', title: '', letterhead: null, blocks: [{ kind: 'text', text: 'For Leela Kothri' }] }) as Made).faults, [])
  // Counted checks, asked for by the coworker.
  const checks = [{ is: 'headings', file: 'Offer', all: ['Fees', 'Scope'] }, { is: 'sum', file: good.file, column: 'Amount', equals: null }, { is: 'has', file: 'brief.txt', all: ['P-412'] }, { is: 'there', file: 'Plan.pdf' }]
  assert.deepEqual(await done(asha, job, 'files.check', { checks }), { right: false, wrong: ['f2 Offer.docx: the heading "Scope" is missing', 'there is no file "Plan.pdf"'] })
  assert.deepEqual(await done(asha, job, 'files.check', { checks: checks.slice(1, 3) }), { right: true, wrong: [] })
  assert.match(await failed(ravi, other, 'files.read', { file: good.file, from: 0 }), /no-such-file/)
})

test('a long file shows its end with the first part, counted as read; the gap between them is named', { skip }, async () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `row ${i} of the bill of quantities`)
  const whole = [...lines, 'Total ₹ 4,50,000', 'Signed: Leela, 4 March 2026'].join('\n')
  const job = await begin(asha, [await put(asha, 'bill.txt', whole), await put(asha, 'short.txt', 'just this')])
  type Part = { text: string; next: number | null; theEnd?: string; theEndFrom?: number }
  const a = await act(asha, job, 'files.read', { file: 'f1', from: 0 })
  assert.equal(a.status, 'done')
  const r = (a as unknown as { result: Part }).result
  assert.match(r.theEnd!, /^row \d+ of the bill[^]*Total ₹ 4,50,000\nSigned: Leela, 4 March 2026$/)
  assert.ok(r.theEnd!.length / (r.text.length + r.theEnd!.length) > 0.17 && r.theEnd!.length / (r.text.length + r.theEnd!.length) < 0.23, 'one fifth, as the engine does it')
  assert.equal(whole.slice(r.theEndFrom), r.theEnd)
  assert.equal(whole.slice(0, r.next!), r.text)
  assert.ok(r.next! < r.theEndFrom!)
  assert.deepEqual((a as unknown as { cover: { opened: Array<{ span: object }> } }).cover.opened.map((o) => o.span), [{ from: 0, to: r.next, of: whole.length }, { from: r.theEndFrom, to: whole.length, of: whole.length }])
  const second: Part = await done(asha, job, 'files.read', { file: 'f1', from: r.next })
  assert.equal(second.theEnd, undefined)
  assert.equal((await done(asha, job, 'files.read', { file: 'f2', from: 0 }) as Part).theEnd, undefined)
})

test('limits hold: waiting files, files in one message, size of a job', { skip }, async () => {
  const lim = { orgId: 'firm-l', userId: 'mira' }
  const ids: string[] = []
  for (let i = 0; i < 30; i++) ids.push(await put(lim, `${i}.txt`, 'x'))
  assert.deepEqual(await upload(t.db, lim, 'more.txt', Buffer.from('x')), { ok: false, why: 'too-many-files' })
  assert.deepEqual(await desk.start(lim, { goal: 'x', coworkerId: 'w05', modelId: 'qwen', files: ids.slice(0, 11) }), { ok: false, why: 'files-not-found' })
  await t.q(`UPDATE "CoworkerFile" SET "createdAt" = now() - interval '25 hours' WHERE "userId" = 'mira'`)
  await put(lim, 'today.txt', 'x')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerFile" WHERE "userId" = 'mira'`)).length, 1, 'files nobody sent are cleared after a day')
  const job = await begin(lim, [])
  await keep(t.db, { ...lim, jobId: job, actionId: 'a' }, 'coworker', 'x', Buffer.from('x'))
  await t.q(`UPDATE "CoworkerFile" SET "size" = 209715200 WHERE "jobId" = $1`, job)
  assert.deepEqual(await keep(t.db, { ...lim, jobId: job, actionId: 'b' }, 'coworker', 'x', Buffer.from('x')), { ok: false, why: 'too-many-files' })
})

test('what was really read is counted by the program, also when helpers do the reading; long files come in parts without a hidden gap', { skip }, async () => {
  const words = Array.from({ length: 5200 }, (_, i) => `w${i}`).join('\n')
  const [short, long, never] = [await put(asha, 'short.txt', 'Road 9 m'), await put(asha, 'long.txt', words), await put(asha, 'old.txt', 'old')]
  const seen: string[] = []
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask) => {
    const goal = ask.messages[1]!.text
    const turn = ask.messages.filter((m) => m.role === 'assistant').length
    const last = ask.messages.filter((m) => !m.text.startsWith('Keep in mind.')).at(-1)!.text
    if (/head coworker/.test(ask.messages[0]!.text)) {
      if (turn === 0) return reply('', ['team__ask', { coworker: 'w05', why: 'long-work', task: 'Read these', files: ['f1', 'f2', 'f3'] }])
      if (/What was not read/.test(last)) { seen.push(last); return reply('I read two. The third is old, so I left it.') }
      seen.push(last)
      return reply('I read all the files.')
    }
    assert.match(goal, /Files to use/)
    if (turn === 0) return reply('', ['files__read', { file: 'f1', from: 0 }])
    seen.push(last)
    const next = /"next":(\d+)/.exec(last)
    return next || turn === 1 ? reply('', ['files__read', { file: 'f2', from: Number(next?.[1] ?? 0) }]) : reply('Read both.')
  } })
  const runner = new Runner({ db: t.db, gate, door, keys, coworker: async (_o, id) => defFor(id, registry), onError: (_j, e) => { throw e } })
  const s = await desk.start(asha, { goal: 'Read all three files and sum them up', coworkerId: 'w01', modelId: 'qwen', files: [short, long, never] })
  assert.ok(s.ok)
  for (let i = 0; i < 20 && (await runner.runOne()); i++);
  const j = (await desk.job(asha, s.id))!
  assert.equal(j.answer, "I read two. The third is old, so I left it.\n\nForge's count: read 2 of 3 files in full. Not opened: old.txt.", JSON.stringify(j, null, 1))
  // The helper saw every single word: no part lost its end on the way.
  const all = seen.join('\n')
  for (const i of [0, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5199]) assert.match(all, new RegExp(`\\bw${i}\\b`))
  const missing = Array.from({ length: 5200 }, (_, i) => `w${i}`).filter((x) => !new RegExp(`(?<!\\w)${x}(?!\\d)`).test(all))
  assert.deepEqual(missing, [])
  assert.ok(seen.some((x) => /"read":\["short\.txt","long\.txt"\]/.test(x)), 'the head is told what its helper opened')
})

test('files a helper put to use without reading them are not "left out"', { skip }, async () => {
  const page = async () => { const d = await PDFDocument.create(); d.addPage([200, 200]); return d.save() }
  const [a, b] = [await put(asha, 'one.pdf', await page()), await put(asha, 'two.pdf', await page())]
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask) => {
    const turn = ask.messages.filter((m) => m.role === 'assistant').length
    if (/head coworker/.test(ask.messages[0]!.text)) return turn === 0 ? reply('', ['team__ask', { coworker: 'w05', why: 'long-work', task: 'Join these', files: ['f1', 'f2'] }]) : reply('Joined.')
    return turn === 0 ? reply('', ['pdf__merge', { files: ['f1', 'f2'], name: 'Joined' }]) : reply('Joined.')
  } })
  const runner = new Runner({ db: t.db, gate, door, keys, coworker: async (_o, id) => defFor(id, registry), onError: (_j, e) => { throw e } })
  const s = await desk.start(asha, { goal: 'Join these two', coworkerId: 'w01', modelId: 'qwen', files: [a, b] })
  assert.ok(s.ok)
  for (let i = 0; i < 20 && (await runner.runOne()); i++);
  assert.equal((await desk.job(asha, s.id))!.answer, 'Joined.')
})
