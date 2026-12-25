// Changing files the way a coworker does it: through the tool and the gate, on a real Postgres, with the real box. Then
// the three hard jobs from start to end: the priced list, the client's form, the letter on the firm's own paper.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as XLSX from 'xlsx'

import { upload } from '../../../lib/coworkers/files'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { BOQ_ITEMS, differing, letterhead, pricedBoq, tenderForm, unpack } from '../../coworkers-lab/office-made'
import { asha, filesLab, realOffice, zoya, type FilesLab } from './files-lab'
import { skip } from './harness'
import { makeWorld, type Heard, type Say } from './world'

let l: FilesLab
before(async () => { if (!skip) l = await filesLab((db, office) => fileTools({ db, office })) })
after(async () => { if (!skip) await l.t.close() })

interface Changed { file: string; name: string; holds: string; faults: string[]; changed: Array<{ place: string; was: string; now: string }>; stillOpen: string[] }
const sumOf = (more = 0): number => BOQ_ITEMS.reduce((n, [, , q, p]) => n + q * p, 0) + more

test('a new version is made, the file of the person stays as it is, and the answer lists old and new', { skip }, async () => {
  const was = await pricedBoq()
  const id = await l.put(asha, 'BOQ priced.xlsx', was)
  const job = await l.begin(asha, [id])
  const seen = await l.done<{ text: string; blanks: number }>(asha, job, 'docs.places', { file: 'f1', from: 0 })
  assert.match(seen.text, /B5: Excavation in ordinary soil \| C5: cum \| D5: 120 \| E5: 450 \| F5: 54000 \(=D5\*E5\)/)
  const r = await l.done<Changed>(asha, job, 'docs.change', { file: 'f1', name: 'BOQ priced v2', changes: [
    { do: 'set', place: 'BOQ!E6', now: 5500, replace_formula: false },
    { do: 'add-rows', table: 'BOQ', after: 8, rows: [[5, 'Plaster 12 mm', 'sqm', 900, 310, null]] },
  ] })
  assert.deepEqual([r.file, r.name, r.faults], ['f2', 'BOQ priced v2.xlsx', []])
  assert.deepEqual(r.changed, [{ place: 'BOQ!E6', was: '5200', now: '5500' }, { place: 'BOQ, new row 9', was: '', now: '5 | Plaster 12 mm | sqm | 900 | 310 | =D9*E9' }])
  assert.ok((await l.bytesOf(job, 'f1')).equals(was), 'the first file is the same byte for byte')
  const s = XLSX.read(await l.bytesOf(job, 'f2'), { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([s.F6!.v, s.F10!.f, s.F10!.v], [165000, 'SUM(F5:F9)', sumOf(9000 + 279000)])
  assert.ok((await l.done<{ text: string }>(asha, job, 'files.read', { file: 'f2', from: 0 })).text.includes('Plaster 12 mm'))
})

test('refused in plain words, and nothing is kept: a formula, a missing place, a place that stands twice, a PDF, a stranger’s file', { skip }, async () => {
  const id = await l.put(asha, 'BOQ.xlsx', await pricedBoq())
  const form = await l.put(asha, 'form.docx', await tenderForm())
  const text = await l.put(asha, 'a.txt', 'words')
  const job = await l.begin(asha, [id, form, text])
  const change = (file: string, ...changes: unknown[]) => l.failed(asha, job, 'docs.change', { file, name: 'x', changes })
  assert.match(await change('f1', { do: 'set', place: 'BOQ!F9', now: 1, replace_formula: false }), /this-cell-holds-a-formula: BOQ!F9 \(=SUM\(F5:F8\)\)/)
  assert.match(await change('f2', { do: 'words', was: 'TURNOVER', now: 'x', place: null, all: false }), /not-found-in-the-file/)
  assert.match(await change('f2', { do: 'words', was: 'bidder', now: 'x', place: null, all: false }), /stands-more-than-once/)
  assert.match(await change('f3', { do: 'set', place: 'p1', now: 'x', replace_formula: false }), /not-an-office-file/)
  assert.equal((await l.done<unknown[]>(asha, job, 'files.list', {})).length, 3, 'nothing was kept')
  const theirs = await l.begin(zoya, [])
  assert.match(await l.failed(zoya, theirs, 'docs.places', { file: id, from: 0 }), /no-such-file/)
})

test('the same step asked for twice gives the same one file', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'form.docx', await tenderForm())])
  const args = { file: 'f1', name: 'Form', values: [{ blank: 'b1', value: 'Neem Tree' }] }
  const [a, b] = [await l.done<Changed>(asha, job, 'docs.fill', args, 'same'), await l.done<Changed>(asha, job, 'docs.fill', args, 'same')]
  assert.deepEqual(a, b)
  assert.ok(a.stillOpen.some((x) => x.includes('Contact phone')), JSON.stringify(a.stillOpen))
  assert.equal((await l.done<unknown[]>(asha, job, 'files.list', {})).length, 2)
})

// The whole job: the person writes, the coworker looks, acts through the gate and answers.
const jobWith = async (name: string, bytes: Buffer, goal: string, script: (h: Heard) => Say) => {
  const office = realOffice()
  // What goes wrong inside the script is told here: the runner only sees a model that failed.
  const slips: string[] = []
  const w = await makeWorld(l.t, (h) => { try { return script(h) } catch (e) { slips.push(`${String(e)}\n${h.last.slice(0, 1500)}`); throw e } }, { more: () => fileTools({ db: l.t.db, office }), without: ['files'] })
  const j = await w.job(goal)
  const [row] = await l.t.q<{ organizationId: string; userId: string }>(`SELECT "organizationId", "userId" FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
  const who = { orgId: row!.organizationId, userId: row!.userId }
  const up = await upload(l.t.db, who, name, bytes)
  assert.ok(up.ok)
  await l.t.q(`UPDATE "CoworkerFile" SET "jobId" = $2, "no" = 1 WHERE "id" = $1`, up.file.id, j.jobId)
  await w.drain()
  assert.deepEqual(slips, [])
  assert.deepEqual(w.faults, [])
  const end = await w.row(j.jobId)
  assert.equal(end.status, 'done', JSON.stringify(end))
  const [made] = await l.t.q<{ bytes: Buffer; name: string; no: number }>(`SELECT "bytes", "name", "no" FROM "CoworkerFile" WHERE "jobId" = $1 AND "source" = 'coworker' ORDER BY "no" DESC LIMIT 1`, j.jobId)
  return { w, end, made: Buffer.from(made!.bytes), name: made!.name }
}

test('whole job: "Update our priced BOQ with the new steel rate and add two items, keep the format"', { skip }, async () => {
  const was = await pricedBoq()
  const { made, end } = await jobWith('Priced BOQ.xlsx', was, 'Update our priced BOQ: steel is 82 now, add plaster 900 sqm at 310 and doors 14 nos at 9500. Keep the format.', (h) => {
    if (h.turn === 1) return [['docs.places', { file: 'f1', from: 0 }]]
    if (h.turn === 2) { const row = /E(\d+): 78\.50?/.exec(h.last)![1]!; return [['docs.change', { file: 'f1', name: 'Priced BOQ rev 1', changes: [{ do: 'set', place: `BOQ!E${row}`, now: 82, replace_formula: false }, { do: 'add-rows', table: 'BOQ', after: Number(row), rows: [[5, 'Plaster 12 mm', 'sqm', 900, 310, null], [6, 'Flush doors', 'nos', 14, 9500, null]] }] }]] }
    if (h.turn === 3) assert.match(h.last, /"faults": ?\[\]/)
    return 'Priced BOQ rev 1.xlsx is ready: steel 78.50 is now 82, two rows are new.'
  })
  const total = sumOf(4200 * 3.5 + 279000 + 133000)
  const s = XLSX.read(made, { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([s.E8!.v, s.F8!.v, s.F9!.f, s.F10!.v, s.F11!.f, s.F11!.v, Math.round(Number(s.F13!.v))], [82, 344400, 'D9*E9', 133000, 'SUM(F5:F10)', total, Math.round(total * 1.18)])
  assert.match(end.answer ?? '', /rev 1/)
  const same = await differing(was, made)
  for (const p of ['xl/styles.xml', 'xl/sharedStrings.xml', 'xl/theme/theme1.xml']) assert.ok(!same.includes(p), `${p} was changed`)
})

test('whole job: "Fill in the client’s Word tender form"', { skip }, async () => {
  const was = await tenderForm()
  const { made } = await jobWith('Tender form.docx', was, 'Fill in the tender form for Neem Tree Architects, GST 36AAAAA0000A1Z5, offer Rs. 12,50,000.', (h) => {
    if (h.turn === 1) return [['docs.places', { file: 'f1', from: 0 }]]
    if (h.turn === 2) return [['docs.fill', { file: 'f1', name: 'Tender form filled', values: [{ blank: 'b1', value: 'Neem Tree Architects' }, { blank: 'b2', value: '36AAAAA0000A1Z5' }, { blank: 'bidder', value: 'Neem Tree Architects' }, { blank: 'b4', value: '12,50,000' }, { blank: 'Registered contractor', value: 'yes' }] }]]
    if (h.turn === 3) assert.match(h.last, /stillOpen/)
    return 'Tender form filled.docx is ready. Still open: the amount in words, the date, the class, the office address and phone, the list of similar works, the signature.'
  })
  assert.deepEqual(await differing(was, made), ['word/document.xml'], 'header, footer, logo and styles are the same byte for byte')
  const xml = (await unpack(made))['word/document.xml']!.toString('utf8')
  assert.equal(xml.split('Neem Tree Architects').length - 1, 4, 'the name, the offer and both copies of the seal')
  assert.match(xml, /☑/)
})

test('whole job: "Put this letter on our letterhead"', { skip }, async () => {
  const was = await letterhead()
  const { made } = await jobWith('Letterhead.docx', was, 'Write to Example Housing Society on our letterhead: the visit is on 5 January 2027.', (h) => {
    if (h.turn === 1) return [['docs.places', { file: 'f1', from: 0 }]]
    if (h.turn === 2) return [['docs.letter', { file: 'f1', name: 'Letter to society', after: null, values: [{ blank: 'date', value: '24 December 2026' }, { blank: 'receiver', value: 'Example Housing Society' }], blocks: [{ kind: 'text', text: 'Subject: Site visit on 5 January 2027' }, { kind: 'text', text: 'Dear Sir or Madam,\nwe will visit on 5 January 2027.' }, { kind: 'text', text: 'नमस्ते' }] }]]
    return 'Letter to society.docx is ready.'
  })
  assert.deepEqual(await differing(was, made), ['word/document.xml'])
  const xml = (await unpack(made))['word/document.xml']!.toString('utf8')
  for (const w of ['24 December 2026', 'Example Housing Society', 'Subject: Site visit on 5 January 2027', 'नमस्ते']) assert.ok(xml.includes(w), w)
  assert.ok(!xml.includes('{{'))
})
