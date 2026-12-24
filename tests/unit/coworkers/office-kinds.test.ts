// More kinds of files: old Office, OpenDocument, files with macros, ZIP files. Read as plain data; nothing in them runs.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as XLSX from 'xlsx'

import { boxOf, typeOf } from '../../../lib/coworkers/file-kinds'
import { cleanName } from '../../../lib/coworkers/files'
import { namesFor } from '../../../lib/coworkers/tools-unpack'
import type { OfficeWork } from '../../../lib/coworkers/office'
import { differing, letterhead, pricedBoq, tenderForm, unpack } from '../../coworkers-lab/office-made'
import { liar, oldOffice, oldSlidesFile, oldWordFile, openDoc, withMacro, zipOf } from '../../coworkers-lab/old-made'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); if (!a.ok) assert.fail(a.why); return a.value }
const kind = (b: Buffer, name = 'x'): string => { const t = typeOf(name, b); return 'type' in t ? t.type : t.why }
const read = async (b: Buffer): Promise<{ text: string; notes: string[]; pages?: number }> => await ok({ do: 'read', type: boxOf(kind(b)), bytes: b }) as never
const why = async (w: OfficeWork): Promise<string> => { const a = await office.open(w); return a.ok ? 'opened' : a.why }
const book = (type: 'biff8' | 'ods' | 'xlsb'): Buffer => {
  const b = XLSX.utils.book_new()
  const s = XLSX.utils.aoa_to_sheet([['Item', 'Qty', 'Rate', 'Amount'], ['Excavation', 120, 450, null], ['ईंट', 40, 7.5, null]])
  s.D2 = { t: 'n', v: 54000, f: 'B2*C2' }
  s.D3 = { t: 'n', v: 300, f: 'B3*C3' }
  XLSX.utils.book_append_sheet(b, s, 'Rates')
  return XLSX.write(b, { type: 'buffer', bookType: type }) as Buffer
}

test('an old Word file: headings, tables with an empty cell, Hindi, a link, a footnote', async () => {
  const f = oldWordFile([
    { head: 1, text: 'Scope of work' }, 'The contractor\u00a0keeps the site clean.', 'यह दर केवल 2026 के लिए है।', 'See \x13 HYPERLINK "http://example.com" \x14our list\x15 for rates.',
    { row: ['Item', 'Unit', 'Rate'] }, { row: ['Cement', '', '385.50'] }, { row: ['ईंट', 'nos', '9'] }, { head: 2, text: 'Payment' }, 'Within 30 days.',
  ], { foot: 'Rates without tax.' })
  assert.equal(kind(f, 'Tender.doc'), 'doc')
  const r = await read(f)
  assert.equal(r.text, '# Scope of work\nThe contractor keeps the site clean.\nयह दर केवल 2026 के लिए है।\nSee our list for rates.\nItem | Unit | Rate\nCement |  | 385.50\nईंट | nos | 9\n## Payment\nWithin 30 days.\n\n(footnotes)\nRates without tax.')
  assert.match(r.notes[0]!, /old Word file/)
  assert.deepEqual((await ok({ do: 'tables', type: 'doc', bytes: f })).tables, [{ name: 'table 1', rows: [['Item', 'Unit', 'Rate'], ['Cement', '', '385.50'], ['ईंट', 'nos', '9']] }])
  assert.equal(await why({ do: 'read', type: 'doc', bytes: oldWordFile(['x'], { locked: true }) }), 'locked-with-a-password')
  assert.equal(await why({ do: 'read', type: 'doc', bytes: oldOffice({ WordDocument: Buffer.alloc(600, 1) }) }), 'too-old-to-read')
  // Broken in the middle: never made-up words, never a hanging program.
  for (const n of [700, 1600, 2300]) assert.ok(['cannot-be-opened', 'too-old-to-read'].includes(await why({ do: 'read', type: 'doc', bytes: f.subarray(0, n) })), String(n))
})

test('an old PowerPoint file: the slides as they are now, not as they were saved before', async () => {
  const f = oldSlidesFile([{ listed: ['Design review', 'Ground floor\rFirst floor'], own: ['Scale 1:100'] }, { listed: ['लागत'], own: [] }], { earlier: 'Old title' })
  assert.equal(kind(f), 'ppt')
  const r = await read(f)
  assert.equal(r.text, '[slide 1]\nDesign review\nGround floor\nFirst floor\nScale 1:100\n\n[slide 2]\nलागत')
  assert.equal(r.pages, 2)
})

test('old, OpenDocument and binary sheets: values, formulas and tables', async () => {
  for (const [type, is] of [['biff8', 'xls'], ['ods', 'ods'], ['xlsb', 'xlsb']] as const) {
    const f = book(type)
    assert.equal(kind(f), is)
    const r = await read(f)
    assert.match(r.text, /^\[sheet Rates\]\nA1: Item \| B1: Qty/, is)
    // The program that writes the old and the binary kind here leaves formulas out; their answers are there.
    assert.match(r.text, is !== 'ods' ? /D2: 54000/ : /D2: 54000 \(=.?B2\*.?C2/, is)
    assert.match(r.text, /A3: ईंट/, is)
    const { tables } = await ok({ do: 'tables', type: boxOf(is), bytes: f }) as { tables: Array<{ name: string; rows: unknown[][] }> }
    assert.deepEqual([tables[0]!.name, tables[0]!.rows[2]![2]], ['Rates', 7.5], is)
  }
})

test('OpenDocument texts and slides: headings, lists, tables, spaces; comments and struck-out words are left out and named', async () => {
  const row = (...c: string[]): string => `<table:table-row>${c.map((x) => `<table:table-cell><text:p>${x}</text:p></table:table-cell>`).join('')}</table:table-row>`
  const t = await openDoc('text', `<text:tracked-changes><text:changed-region><text:deletion><text:p>struck out</text:p></text:deletion></text:changed-region></text:tracked-changes><text:h text:outline-level="2">Terms &amp; rates</text:h><text:p>Pay<text:s text:c="2"/>in 30<text:tab/>days<office:annotation><dc:creator>A</dc:creator><text:p>my remark</text:p></office:annotation>.</text:p><text:list><text:list-item><text:p>सीमेंट</text:p></text:list-item></text:list><table:table>${row('Item', 'Rate')}<table:table-row><table:table-cell><text:p>Sand</text:p><text:p>fine</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1000"/></table:table-row>${row('Steel', '78')}</table:table>`)
  assert.equal(kind(t), 'odt')
  const r = await read(t)
  assert.equal(r.text, '## Terms & rates\nPay  in 30\tdays.\n- सीमेंट\nItem | Rate\nSand fine\nSteel | 78')
  assert.deepEqual(r.notes.sort(), ['This document has comments.', 'This document has tracked changes that are not settled.'])
  const s = await openDoc('presentation', '<draw:page><draw:frame><draw:text-box><text:p>Plan</text:p></draw:text-box></draw:frame><presentation:notes><text:p>say hello</text:p></presentation:notes></draw:page><draw:page><text:p>Costs</text:p></draw:page>')
  assert.equal(kind(s), 'odp')
  assert.equal((await read(s)).text, '[slide 1]\nPlan\n[notes]\nsay hello\n\n[slide 2]\nCosts')
  assert.equal(await why({ do: 'read', type: 'odt', bytes: await openDoc('text', '<!DOCTYPE x [<!ENTITY a "b">]><text:p>&a;</text:p>') }), 'cannot-be-opened')
})

test('files with macros are read and changed as data; the macro comes out byte for byte and the person is told', async () => {
  const macro = Buffer.from([1, 2, 3, 250, 0, 9])
  for (const [bytes, folder, is] of [[await tenderForm(), 'word', 'docm'], [await pricedBoq(), 'xl', 'xlsm']] as const) {
    const f = await withMacro(bytes, folder, macro)
    assert.equal(kind(f), is)
    assert.ok((await read(f)).notes.some((n) => /macros .*never opens or runs/.test(n)), is)
  }
  const boq = await withMacro(await pricedBoq(), 'xl', macro)
  const r = await ok({ do: 'change', kind: 'sheet', bytes: boq, what: { changes: [{ do: 'set', place: 'BOQ!E6', now: 5500, replace_formula: false }] } })
  assert.ok((await unpack(r.bytes as Uint8Array))['xl/vbaProject.bin']!.equals(macro))
  assert.ok(!(await differing(boq, r.bytes as Uint8Array)).includes('xl/vbaProject.bin'))
  assert.equal((await read(await letterhead())).notes.some((n) => /macros/.test(n)), false)
})

test('what a file is comes from its own list of parts: an Office file inside a ZIP or an old file does not make it one', async () => {
  const boq = await pricedBoq()
  assert.equal(kind(await zipOf({ 'BOQ.xlsx': boq, 'form.docm': await withMacro(await tenderForm(), 'word') }, true), 'Tender.docx'), 'zip')
  assert.equal(kind(oldOffice({ WordDocument: Buffer.alloc(5000), 'ObjectPool/_1/Workbook': Buffer.alloc(5000) })), 'doc')
  assert.equal(kind(oldOffice({ Workbook: Buffer.alloc(5000), 'MBD1/WordDocument': Buffer.alloc(5000) })), 'xls')
  assert.equal(kind(oldOffice({ EncryptedPackage: Buffer.alloc(5000), EncryptionInfo: Buffer.alloc(200) }), 'a.docx'), 'locked')
  assert.equal(kind(oldOffice({ Contents: Buffer.alloc(5000) }), 'house.rvt'), 'unknown-type')
  assert.deepEqual([kind(Buffer.from('Rar!\x1a\x07')), kind(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))], ['other-packing', 'other-packing'])
  assert.deepEqual([cleanName('a.xls', 'xls'), cleanName('Form.DOCM', 'docm'), cleanName('all.zip', 'zip'), cleanName('x.pdf', 'zip')], ['a.xls', 'Form.docm', 'all.zip', 'x.zip'])
  // Any broken head of an old file ends with a word, not with an error.
  const whole = oldWordFile(['x'])
  for (let i = 0; i < 60; i++) { const b = Buffer.from(whole.subarray(0, 512 + i * 97)); b[(i * 37) % 512] = 255; assert.ok(['doc', 'unknown-type', 'locked', 'txt'].includes(kind(b))) }
})

type Out = { files: Array<{ name: string; bytes: Uint8Array }>; left: Array<{ name: string; why: string }>; missing: string[] }
test('a ZIP file: files out, also from a ZIP inside; programs, bombs, locked and too deep ones stay in', async () => {
  const boq = await pricedBoq()
  const z = await zipOf({
    'Tender/BOQ.xlsx': boq, 'Tender/नोट.txt': 'नमस्ते', 'setup.exe': 'MZ..', 'photo.jpg.scr': 'x', 'hidden.txt': Buffer.from('MZ\0program'), '__MACOSX/a.txt': 'junk', 'Drawings.zip': await zipOf({ 'A-101.txt': 'plan', 'more.zip': await zipOf({ 'deep.txt': 'deep', 'deeper.zip': await zipOf({ 'x.txt': 'x' }) }) }),
  })
  assert.equal(kind(z), 'zip')
  assert.match((await read(z)).text, /^A ZIP file with 6 files:\n- Tender\/BOQ\.xlsx \(\d+ KB\)/)
  const r = await ok({ do: 'unpack', bytes: z, only: null }) as unknown as Out
  assert.deepEqual(r.files.map((f) => f.name), ['Tender/BOQ.xlsx', 'Tender/नोट.txt', 'Drawings.zip/A-101.txt', 'Drawings.zip/more.zip/deep.txt'])
  assert.ok(Buffer.from(r.files[0]!.bytes).equals(boq))
  assert.deepEqual(r.left, [{ name: 'setup.exe', why: 'a-program' }, { name: 'photo.jpg.scr', why: 'a-program' }, { name: 'hidden.txt', why: 'a-program' }, { name: 'Drawings.zip/more.zip/deeper.zip', why: 'packed-too-deep' }])
  const some = await ok({ do: 'unpack', bytes: z, only: ['boq.XLSX', 'a-101.txt', 'gone.pdf'] }) as unknown as Out
  assert.deepEqual([some.files.map((f) => f.name), some.missing], [['Tender/BOQ.xlsx', 'Drawings.zip/A-101.txt'], ['gone.pdf']])
  const inner = await ok({ do: 'unpack', bytes: z, only: ['Drawings.zip'] }) as unknown as Out
  assert.deepEqual(inner.files.map((f) => f.name), ['Drawings.zip/A-101.txt', 'Drawings.zip/more.zip/deep.txt'])
})

test('a ZIP bomb is stopped while it swells, whatever it says about its size; so are too many files', async () => {
  const lied = await ok({ do: 'unpack', bytes: await liar(80_000_000, 1000), only: null }) as unknown as Out
  assert.deepEqual([lied.files, lied.left], [[], [{ name: 'plan.txt', why: 'too-big' }]])
  const big = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${i}.txt`, Buffer.alloc(15_000_000, 65)]))
  const four = await ok({ do: 'unpack', bytes: await zipOf(big), only: null }) as unknown as Out
  assert.deepEqual([four.files.length, four.left.map((x) => x.why)], [4, ['too-big', 'too-big', 'too-big', 'too-big']], 'all together 60 MB')
  // The same small ZIP inside many: what was unpacked on the way counts too.
  const one = await zipOf({ 'a.txt': big['0.txt']! })
  const nest = await ok({ do: 'unpack', bytes: await zipOf(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}.zip`, one]))), only: null }) as unknown as Out
  assert.deepEqual([nest.files.length, nest.left.map((x) => x.why)], [4, ['too-big', 'too-big']])
  const many = await ok({ do: 'unpack', bytes: await zipOf(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${i}.txt`, 'x']))), only: null }) as unknown as Out
  assert.deepEqual([many.files.length, many.left.length], [60, 40])
  const crowd = await ok({ do: 'unpack', bytes: await zipOf(Object.fromEntries(Array.from({ length: 5100 }, (_, i) => [`${i}.txt`, 'x']))), only: ['5090.txt'] }) as unknown as Out
  assert.deepEqual([crowd.files.length, crowd.left.map((x) => x.why)], [0, ['too-many-files']])
})

test('two files of one name from two folders keep their folder in the name', () => {
  assert.deepEqual(namesFor(['A/plan.pdf', 'B/plan.pdf', 'C/x.pdf', 'plan.pdf']), ['A - plan.pdf', 'B - plan.pdf', 'x.pdf', 'plan.pdf'])
})
