// Old Office files, files with macros and ZIP files the way a coworker meets them: through the tool and the gate, on a real Postgres.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { upload } from '../../../lib/coworkers/files'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { tableTools } from '../../../lib/coworkers/tools-tables'
import { pricedBoq, tenderForm, unpack } from '../../coworkers-lab/office-made'
import { oldWordFile, withMacro, zipOf } from '../../coworkers-lab/old-made'
import { asha, filesLab, zoya, type FilesLab } from './files-lab'
import { skip } from './harness'

let l: FilesLab
before(async () => { if (!skip) l = await filesLab((db, office) => [...fileTools({ db, office }), ...tableTools({ db, office })]) })
after(async () => { if (!skip) await l.t.close() })
interface Out { files: Array<{ file: string; name: string; from: string }>; left: Array<{ name: string; why: string }> }

test('a tender packed as a ZIP: its files come into the job, each through the same door; run again it keeps nothing twice', { skip }, async () => {
  const z = await zipOf({ 'Tender/BOQ.xlsx': await pricedBoq(), 'Tender/Terms.doc': oldWordFile([{ head: 1, text: 'Payment' }, 'Within 30 days.']), 'Tender/plan.dwg': Buffer.from('AC1032\0\0\0'), 'run.bat': 'del *' })
  const job = await l.begin(asha, [await l.put(asha, 'Tender.zip', z)])
  assert.match((await l.done<{ text: string }>(asha, job, 'files.read', { file: 'f1', from: 0 })).text, /Tender\/Terms\.doc/)
  const r = await l.done<Out>(asha, job, 'files.unpack', { file: 'f1', only: null }, 'one')
  assert.deepEqual(r.files.map((f) => [f.file, f.name, f.from]), [['f2', 'BOQ.xlsx', 'Tender/BOQ.xlsx'], ['f3', 'Terms.doc', 'Tender/Terms.doc']])
  assert.deepEqual(r.left, [{ name: 'run.bat', why: 'a program: Forge never opens one' }, { name: 'Tender/plan.dwg', why: 'a kind Forge does not open' }])
  assert.deepEqual(await l.done<Out>(asha, job, 'files.unpack', { file: 'f1', only: null }, 'one'), r)
  const [n] = await l.t.q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerFile" WHERE "jobId" = $1`, job)
  assert.equal(Number(n!.n), 3)
  assert.match((await l.done<{ text: string }>(asha, job, 'files.read', { file: 'f3', from: 0 })).text, /^# Payment\nWithin 30 days\./)
  // Taken out means given by the person, not made by the coworker.
  assert.deepEqual((await l.done<Array<{ id: string; from: string }>>(asha, job, 'files.list', {})).map((f) => f.from), ['person', 'computer', 'computer'])
  const [label] = await l.t.q<{ label: number }>(`SELECT "label" FROM "CoworkerJob" WHERE "id" = $1`, job)
  assert.equal(label!.label, 2)
})

test('only the named files come out, and a name that is not in it is told', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'P.zip', await zipOf({ 'a.txt': 'one', 'b.txt': 'two' }))])
  const r = await l.done<{ files: Array<{ name: string }>; left: Array<{ name: string; why: string }> }>(asha, job, 'files.unpack', { file: 'f1', only: ['a.txt', 'Rates.xlsx'] })
  assert.deepEqual([r.files.map((f) => f.name), r.left], [['a.txt'], [{ name: 'rates.xlsx', why: 'not in this ZIP file' }]])
})

test('what cannot be done with a ZIP or an old file is said plainly; another firm sees nothing', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'P.zip', await zipOf({ 'a.exe': 'MZ' })), await l.put(asha, 'Old.doc', oldWordFile(['Rate Rs 450'])), await l.put(asha, 'x.txt', 'hello')])
  assert.match(await l.failed(asha, job, 'files.unpack', { file: 'f1', only: null }), /nothing-came-out: a\.exe \(a program/)
  assert.match(await l.failed(asha, job, 'files.unpack', { file: 'f3', only: null }), /not-a-zip-file/)
  assert.match(await l.failed(asha, job, 'docs.change', { file: 'f2', name: 'New', changes: [{ do: 'words', was: '450', now: '460', place: null, all: false }] }), /this-kind-can-only-be-read: doc/)
  assert.match(await l.failed(asha, job, 'tables.open', { file: 'f1', only: null }), /take its files out with files\.unpack/)
  assert.notEqual((await l.act(zoya, job, 'files.unpack', { file: 'f1', only: null })).status, 'done')
  for (const [b, why] of [[Buffer.from('Rar!\x1a\x07\0'), 'other-packing'], [Buffer.from('MZ\0\0'), 'unknown-type']] as const) assert.deepEqual(await upload(l.t.db, asha, 'x', b), { ok: false, why })
})

test('a form with macros is filled in: it stays a form with macros, the macro untouched, and the coworker knows', { skip }, async () => {
  const macro = Buffer.from('never run me')
  const job = await l.begin(asha, [await l.put(asha, 'Form.docm', await withMacro(await tenderForm(), 'word', macro))])
  assert.match((await l.done<{ warnings: string[] }>(asha, job, 'files.read', { file: 'f1', from: 0 })).warnings.join(' '), /holds macros/)
  const r = await l.done<{ file: string; name: string }>(asha, job, 'docs.fill', { file: 'f1', name: 'Form filled', values: [{ blank: 'Name of the bidder', value: 'Neem Tree Architects' }] })
  assert.equal(r.name, 'Form filled.docm')
  assert.ok((await unpack(await l.bytesOf(job, r.file)))['word/vbaProject.bin']!.equals(macro))
})

test('the tables of an old Word file can be worked with', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'Rates.doc', oldWordFile([{ row: ['Item', 'Rate'] }, { row: ['Cement', '385.50'] }, { row: ['Sand', '64.50'] }]))])
  const t = await l.done<Array<{ table: string }>>(asha, job, 'tables.open', { file: 'f1', only: null })
  const s = await l.done<{ sums: Array<{ sum: number }> }>(asha, job, 'tables.sum', { table: t[0]!.table, columns: ['Rate'], where: [], by: null })
  assert.equal(s.sums[0]!.sum, 450)
})
