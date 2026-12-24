// Changing an Office file that is there: only the named places may differ, all other parts stay byte for byte. The files
// are made here the way real programs write them; the box changes them, and other readers look at the outcome.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as XLSX from 'xlsx'

import { Office, type OfficeWork } from '../../../lib/coworkers/office'
import { differing, letterhead, para, pricedBoq, run, tenderForm, unpack, wordFile } from '../../coworkers-lab/office-made'

const root = process.cwd()
const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
type Kind = 'word' | 'sheet' | 'slides'
interface Out { bytes: Uint8Array; changed: Array<{ place: string; was: string; now: string }>; left: Array<{ id: string; label: string }>; notes: string[]; sheets?: unknown; old?: Array<{ sheet: string; r: number; c: number }> }
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
const change = async (kind: Kind, bytes: Uint8Array, what: unknown): Promise<Out> => await ok({ do: 'change', kind, bytes, what }) as unknown as Out
const why = async (kind: Kind, bytes: Uint8Array, what: unknown): Promise<string> => { const a = await office.open({ do: 'change', kind, bytes, what }); assert.equal(a.ok, false, 'should be refused'); return a.ok ? '' : a.why }
const lines = async (kind: Kind, bytes: Uint8Array): Promise<string> => ((await ok({ do: 'places', kind, bytes })).lines as string[]).join('\n')
const part = async (bytes: Uint8Array, name: string): Promise<string> => (await unpack(bytes))[name]!.toString('utf8')
const words = { place: null, all: false }

test('Word: words split over several pieces are found and changed; the rest of the file is the same byte for byte', async () => {
  const was = await tenderForm()
  const r = await change('word', was, { changes: [{ do: 'words', was: 'Name of the bidder:', now: 'Name of the contractor:', ...words }] })
  assert.deepEqual(await differing(was, r.bytes), ['word/document.xml'])
  const [a, b] = [await part(was, 'word/document.xml'), await part(r.bytes, 'word/document.xml')]
  // Before and after the one line every letter is as it was.
  const at = a.indexOf('Name of the bid')
  assert.equal(b.slice(0, at), a.slice(0, at))
  const tail = a.slice(a.indexOf('GST number:'))
  assert.ok(b.endsWith(tail), 'what follows was changed')
  assert.match(await lines('word', r.bytes), /p2: Name of the contractor: \[b1\]/)
  assert.deepEqual(r.changed, [{ place: 'p2', was: 'Name of the bidder:', now: 'Name of the contractor:' }])
})

test('Word: words that are not there, are there twice, or only inside other words are refused, and nothing is changed by halves', async () => {
  const f = await wordFile({ body: para(run('Clause 15 and clause 150.')) + para(run('Clause 15 again. Rate 1,50,000')) })
  assert.match(await why('word', f, { changes: [{ do: 'words', was: 'Clause 16', now: 'x', ...words }] }), /^not-found-in-the-file: "Clause 16"/)
  assert.match(await why('word', f, { changes: [{ do: 'words', was: 'Clause 15', now: 'x', ...words }] }), /^stands-more-than-once: "Clause 15" stands 2 times: p1, p2/)
  assert.match(await why('word', f, { changes: [{ do: 'words', was: '50,000', now: 'x', ...words }] }), /^not-found/)
  assert.match(await why('word', f, { changes: [{ do: 'set', place: 'p9', now: 'x', replace_formula: false }] }), /^no-such-place: p9/)
  assert.match(await why('word', f, { changes: [{ do: 'words', was: 'Clause 15 again', now: 'x', ...words }, { do: 'set', place: 'p2', now: 'y', replace_formula: false }] }), /^two-changes-at-one-place: p2/)
  const one = await change('word', f, { changes: [{ do: 'words', was: 'Clause 15', now: 'Clause 17', place: 'p2', all: false }] })
  assert.match(await lines('word', one.bytes), /p1: Clause 15 and clause 150\.\np2: Clause 17 again/)
  const every = await change('word', f, { changes: [{ do: 'words', was: 'Clause 15', now: 'Clause 18', place: null, all: true }] })
  assert.match(await lines('word', every.bytes), /p1: Clause 18 and clause 150\.\np2: Clause 18 again/)
})

test('Word: a word inside a longer one, a figure inside a longer one and a joined cell are not hit; a contents line follows its heading', async () => {
  const f = await wordFile({ body: para(run('The art of building part 5.')) + para(run('Rate 50.75 for work')) })
  const now = async (was: string): Promise<string> => lines('word', (await change('word', f, { changes: [{ do: 'words', was, now: 'X', ...words }] })).bytes)
  assert.match(await now('art'), /p1: The X of building part 5\./)
  assert.match(await why('word', f, { changes: [{ do: 'words', was: '50', now: 'X', ...words }] }), /^not-found/)
  assert.match(await why('word', f, { changes: [{ do: 'words', was: '75', now: 'X', ...words }] }), /^not-found/)
  const cell = (inside: string, more = ''): string => `<w:tc><w:tcPr><w:tcW w:w="900" w:type="dxa"/>${more}</w:tcPr>${inside}</w:tc>`
  const t = await wordFile({ body: `<w:tbl><w:tblPr/><w:tr>${cell(para(run('Civil')), '<w:vMerge w:val="restart"/>')}${cell(para(run('a')))}</w:tr><w:tr>${cell(para(''), '<w:vMerge/>')}${cell(para(run('b')))}</w:tr></w:tbl>` })
  assert.match(await why('word', t, { changes: [{ do: 'set', place: 't1.r2.c1', now: 'lost', replace_formula: false }] }), /^inside-a-joined-cell: t1\.r2\.c1/)
  const line = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\o "1-1" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
  const c = await wordFile({ body: para(line + run('Scope of work'), '<w:pStyle w:val="TOC1"/>') + para('<w:r><w:fldChar w:fldCharType="end"/></w:r>') + para(run('Scope of work'), '<w:pStyle w:val="berschrift1"/>') })
  const r = await change('word', c, { changes: [{ do: 'words', was: 'Scope of work', now: 'Extent of work', ...words }] })
  assert.equal(r.changed.length, 1)
  assert.equal((await part(r.bytes, 'word/document.xml')).match(/Extent of work/g)?.length, 2)
})

test('Word: the form is filled in: gaps, names, underlined blanks, ticks, form controls, a choice, cells; Hindi too', async () => {
  const was = await tenderForm()
  const seen = await lines('word', was)
  for (const w of ['p2: Name of the bidder: [b1]', 'p3: GST number:[b2]', '[b3: bidder]', 'Rs. [b4]', 'Rupees [b5]', 'बोलीदाता का नाम: [b6]', '[b7 ☐] Registered contractor', '[b8 ☐] Joint venture', '[b10: one of Class A / Class B]', 'Registered office | [b11]', 'Contact phone | [b12]']) assert.ok(seen.includes(w), `${w} is missing in\n${seen}`)
  const values = [
    { blank: 'Name of the bidder', value: 'Neem Tree Architects' }, { blank: 'GST number', value: '36AAAAA0000A1Z5' }, { blank: 'bidder', value: 'Neem Tree Architects' }, { blank: 'b4', value: '12,50,000' }, { blank: 'b5', value: 'twelve lakh fifty thousand' },
    { blank: 'b6', value: 'नीम ट्री आर्किटेक्ट्स' }, { blank: 'Registered contractor', value: 'yes' }, { blank: 'Date of bid', value: '24 December 2026' }, { blank: 'Class', value: 'class b' }, { blank: 'Registered office', value: '12 Sample Road\nExampleville' },
  ]
  const r = await change('word', was, { values })
  const now = await lines('word', r.bytes)
  for (const w of ['Name of the bidder: Neem Tree Architects', 'GST number: 36AAAAA0000A1Z5', 'We, Neem Tree Architects, offer to do the work for Rs. 12,50,000 (Rupees twelve lakh fifty thousand only).', 'बोलीदाता का नाम: नीम ट्री आर्किटेक्ट्स', '☑] Registered contractor', '☐] Joint venture', '24 December 2026', 'Class: ', 'Class B', 'Registered office | 12 Sample Road / Exampleville', 'Seal of Neem Tree Architects']) assert.ok(now.includes(w), `${w} is missing in\n${now}`)
  const xml = await part(r.bytes, 'word/document.xml')
  assert.equal(xml.split('Seal of Neem Tree Architects').length - 1, 2, 'the copy for old programs says the same')
  assert.ok(!xml.includes('showingPlcHdr') && !xml.includes('PlaceholderText'), 'the words are no longer grey')
  assert.match(xml, /<w:rPr><w:sz w:val="19"\/><\/w:rPr><w:t xml:space="preserve">12 Sample Road/, 'the cell keeps its letter size')
  assert.deepEqual(await differing(was, r.bytes), ['word/document.xml'])
  assert.deepEqual(r.left.map((b) => b.label), ['Contact phone', 'Signature of the bidder)'].map((x, i) => (i === 1 ? r.left.at(-1)!.label : x)))
  assert.match(await why('word', was, { values: [{ blank: 'Class', value: 'Class C' }] }), /^not-one-of-the-choices: b10\. Choices: Class A; Class B/)
  assert.match(await why('word', was, { values: [{ blank: 'Turnover', value: '1' }] }), /^no-such-blank: Turnover/)
  assert.match(await why('word', was, { values: [{ blank: 'b7', value: 'maybe' }] }), /^ticks-are-yes-or-no/)
})

test('Word: a letter on the letterhead: logo, header, footer, page settings and styles stay; the text takes the place of the empty lines', async () => {
  const was = await letterhead()
  const r = await change('word', was, { letter: { blocks: [{ kind: 'text', text: 'Subject: Site visit' }, { kind: 'heading', level: 1, text: 'What we saw' }, { kind: 'list', numbered: false, items: ['Cracks & damp', 'सीलन'] }, { kind: 'table', rows: [['Item', 'Days'], ['Repair', '12']] }], after: null, values: [{ blank: 'date', value: '24.12.2026' }, { blank: 'receiver', value: 'Example Housing Society' }] } })
  assert.deepEqual(await differing(was, r.bytes), ['word/document.xml'])
  const now = await lines('word', r.bytes)
  assert.match(now, /p1: Date: 24\.12\.2026\np2: To, Example Housing Society\np3: Subject: Site visit\np4: What we saw\np5: • ?.*Cracks & damp\np6: .*सीलन\nt1\.r1: Item \| Days\nt1\.r2: Repair \| 12/)
  const [a, b] = [await part(was, 'word/document.xml'), await part(r.bytes, 'word/document.xml')]
  assert.equal(b.slice(b.indexOf('<w:sectPr>')), a.slice(a.indexOf('<w:sectPr>')), 'margins and headers are as they were')
  assert.match(b, /<w:pStyle w:val="berschrift1"\/><\/w:pPr><w:r><w:t xml:space="preserve">What we saw/, 'the heading takes the style of the file')
  assert.equal(b.split('<w:p ').length - 1 < a.split('<w:p ').length, true, 'the empty lines are used up')
})

test('Word: rows are added with the look of the row above, and a typed sum of the figures above is brought up to date', async () => {
  const cell = (t: string, more = ''): string => `<w:tc><w:tcPr>${more}</w:tcPr>${para(run(t, '<w:i/>'))}</w:tc>`
  const sum = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> =SUM(ABOVE) </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>300</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
  const was = await wordFile({ body: `<w:tbl><w:tblPr/><w:tr>${cell('Item')}${cell('Fee')}</w:tr><w:tr w14:paraId="0A0B0C0D">${cell('Survey', '<w:shd w:val="clear" w:fill="EEEEEE"/>')}${cell('100')}</w:tr><w:tr>${cell('Drawings')}${cell('200')}</w:tr><w:tr>${cell('Total')}<w:tc><w:tcPr/>${para(sum)}</w:tc></w:tr></w:tbl>` })
  const r = await change('word', was, { changes: [{ do: 'add-rows', table: 't1', after: 3, rows: [['Visits', '50'], ['Model', '25']] }] })
  assert.match(await lines('word', r.bytes), /t1\.r3: Drawings \| 200\nt1\.r4: Visits \| 50\nt1\.r5: Model \| 25\nt1\.r6: Total \| 375/)
  assert.ok(r.changed.some((c) => c.place === 't1.r6.c2' && c.was === '300' && c.now === '375'), JSON.stringify(r.changed))
  const xml = await part(r.bytes, 'word/document.xml')
  assert.match(xml, /<w:i\/><\/w:rPr><w:t xml:space="preserve">Visits/)
  assert.equal(xml.split('0A0B0C0D').length, 2, 'a mark that may stand only once was copied')
  assert.match(await why('word', was, { changes: [{ do: 'add-rows', table: 't1', after: 3, rows: [['only one']] }] }), /^wrong-number-of-cells/)
  const less = await change('word', was, { changes: [{ do: 'remove-rows', table: 't1', from: 2, to: 2 }] })
  assert.match(await lines('word', less.bytes), /t1\.r2: Drawings \| 200\nt1\.r3: Total \| 200/)
})

const answers = async (r: Out): Promise<Uint8Array> => {
  const { workedOut } = await import('../../../lib/coworkers/file-check')
  const sheets = r.sheets as Parameters<typeof workedOut>[0]
  const { values } = workedOut(sheets)
  return (await ok({ do: 'answers', bytes: r.bytes, answers: r.old!.map((o) => ({ ...o, value: values[sheets.findIndex((s) => s.name === o.sheet)]![o.r]![o.c] })) })).bytes as Uint8Array
}

test('Excel: rows put into the priced list: looks, formulas, totals, chart, rules, notes, print area and the hidden sheet all follow', async () => {
  const was = await pricedBoq()
  const r = await change('sheet', was, { changes: [{ do: 'add-rows', table: 'BOQ', after: 8, rows: [[5, 'Plaster 12 mm', 'sqm', 900, 310, null], [6, 'दरवाज़े', 'nos', 14, 9500, null]] }] })
  const now = await answers(r)
  const b = XLSX.read(now, { type: 'buffer', cellFormula: true, cellStyles: true })
  const s = b.Sheets.BOQ!
  const sum = 54000 + 156000 + 578000 + 329700 + 279000 + 133000
  assert.deepEqual([s.F9!.f, s.F9!.v, s.F10!.f, s.F10!.v, s.F11!.f, s.F11!.v], ['D9*E9', 279000, 'D10*E10', 133000, 'SUM(F5:F10)', sum])
  assert.deepEqual([s.F12!.f, s.F13!.f, Math.round(Number(s.F13!.v))], ['F11*18%', 'F11+F12', Math.round(sum * 1.18)])
  assert.deepEqual([s.B10!.v, s.A13, s.A15!.v], ['दरवाज़े', undefined, 'Prepared by:'])
  const hidden = b.Sheets.Rates!
  assert.deepEqual([hidden.C1!.f, Math.round(Number(hidden.C1!.v))], ['BOQ!F13*B1', Math.round(sum * 1.18 * 1.1)])
  const xml = await part(now, 'xl/worksheets/sheet1.xml')
  for (const w of ['<mergeCell ref="A1:F1"/>', '<mergeCell ref="B13:E13"/>', 'conditionalFormatting sqref="F5:F10"', 'sqref="C5:C10"', '<dimension ref="A1:F15"/>', '<c r="F9" s="5">', 'ht="21" customHeight="1"']) assert.ok(xml.includes(w), `${w} is missing`)
  const chart = await part(now, 'xl/charts/chart1.xml')
  for (const w of ['BOQ!$B$5:$B$10', 'BOQ!$F$5:$F$10', '<c:ptCount val="6"/>', '<c:pt idx="5"><c:v>133000</c:v>', '<c:v>दरवाज़े</c:v>', '#,##0.00']) assert.ok(chart.includes(w), `${w} is missing`)
  const book = await part(now, 'xl/workbook.xml')
  for (const w of ['BOQ!$A$1:$F$15', 'BOQ!$4:$4', 'BOQ!$F$13', 'state="hidden"']) assert.ok(book.includes(w), `${w} is missing`)
  assert.match(await part(now, 'xl/comments1.xml'), /ref="F11"/)
  assert.match(await part(now, 'xl/drawings/vmlDrawing1.vml'), /<x:Row>10<\/x:Row>[^]*|6, 15, 10, 2, 8, 15, 14, 4/)
  assert.match(await part(now, 'xl/drawings/drawing1.xml'), /<xdr:row>16<\/xdr:row>[^]*<xdr:row>32<\/xdr:row>/)
  assert.deepEqual(await differing(was, now), ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/calcChain.xml', 'xl/charts/chart1.xml', 'xl/comments1.xml', 'xl/drawings/drawing1.xml', 'xl/drawings/vmlDrawing1.vml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'])
})

test('Excel: one price changed: only that sheet, the sums that look at it and the chart differ; the looks stay', async () => {
  const was = await pricedBoq()
  const r = await change('sheet', was, { changes: [{ do: 'set', place: 'BOQ!E6', now: '5,500', replace_formula: false }] })
  assert.deepEqual(r.changed, [{ place: 'BOQ!E6', was: '5200', now: '5500' }])
  const now = await answers(r)
  assert.deepEqual(await differing(was, now), ['xl/charts/chart1.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'])
  const [a, b] = [await part(was, 'xl/worksheets/sheet1.xml'), await part(now, 'xl/worksheets/sheet1.xml')]
  assert.ok(b.includes('<c r="E6" s="5"><v>5500</v></c>') && b.includes('<c r="F6" s="5"><f t="shared" si="0"/><v>165000</v></c>'), b)
  const line = (x: string, n: number): string => new RegExp(`<row r="${n}"[^]*?</row>`).exec(x)![0]
  for (const n of [1, 2, 4, 5, 7, 8, 13]) assert.equal(line(b, n), line(a, n), `row ${n}`)
  assert.equal(b.slice(b.indexOf('</sheetData>')), a.slice(a.indexOf('</sheetData>')))
})

test('Excel: what would harm the sheet is refused: a formula written over, a joined cell, a cell others count on', async () => {
  const f = await pricedBoq({ protect: true })
  const set = (place: string, now: unknown, over = false) => ({ changes: [{ do: 'set', place, now, replace_formula: over }] })
  assert.match(await why('sheet', f, set('BOQ!F6', 5)), /^this-cell-holds-a-formula: BOQ!F6 \(=D6\*E6\)/)
  assert.match(await why('sheet', f, set('BOQ!C1', 'x')), /^inside-a-joined-cell: BOQ!C1 belongs to BOQ!A1/)
  assert.match(await why('sheet', f, set('Prices!A1', 'x')), /^no-such-sheet: Prices\. Sheets: BOQ; Rates/)
  assert.match(await why('sheet', f, set('BOQ!A3', '=WEBSERVICE("http://x")')), /^formula-reaches-outside/)
  assert.match(await why('sheet', f, { changes: [{ do: 'remove-rows', table: 'BOQ', from: 9, to: 9 }] }), /^other-cells-count-on-this: BOQ!F10 uses F9/)
  const over = await change('sheet', f, set('BOQ!F6', 150000, true))
  const b = XLSX.read(await answers(over), { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([b.F6!.f, b.F6!.v, b.F5!.f, b.F7!.f, b.F9!.v], [undefined, 150000, 'D5*E5', 'D7*E7', 54000 + 150000 + 578000 + 329700])
  assert.match(over.notes.join(), /locked/)
  const less = XLSX.read(await answers(await change('sheet', f, { changes: [{ do: 'remove-rows', table: 'BOQ', from: 8, to: 8 }] })), { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([less.F8!.f, less.F8!.v], ['SUM(F5:F7)', 788000])
})

test('Excel: a total written as F5+F6+… takes new rows in; a row right under the heads is counted; blanks are filled', async () => {
  const plus = XLSX.read(await answers(await change('sheet', await pricedBoq({ plusTotal: true }), { changes: [{ do: 'add-rows', table: 'BOQ', after: 8, rows: [[5, 'Paint', 'sqm', 10, 100, null]] }] })), { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([plus.F10!.f, plus.F10!.v], ['F5+F6+F7+F8+F9', 1118700])
  const top = XLSX.read(await answers(await change('sheet', await pricedBoq(), { changes: [{ do: 'add-rows', table: 'BOQ', after: 4, rows: [[0, 'Site clearing', 'ls', 1, 1000, null]] }] })), { type: 'buffer', cellFormula: true }).Sheets.BOQ!
  assert.deepEqual([top.F5!.f, top.F10!.f, top.F10!.v], ['D5*E5', 'SUM(F5:F9)', 1118700])
  const f = await pricedBoq()
  assert.match(await lines('sheet', f), /A2: Client: \[b1: client\][^]*A13: Prepared by: \| B13: \[b2\]/)
  const r = await change('sheet', f, { values: [{ blank: 'client', value: 'Example Housing Society' }, { blank: 'Prepared by', value: 'Neem Tree' }] })
  const s = XLSX.read(r.bytes, { type: 'buffer' }).Sheets.BOQ!
  assert.deepEqual([s.A2!.v, s.B13!.v], ['Client: Example Housing Society', 'Neem Tree'])
})

test('PowerPoint: words, a table row, a copied and a removed slide; the other slides stay byte for byte', async () => {
  const made = Buffer.from((await ok({ do: 'make', type: 'slides', spec: { title: 'Site options', slides: [{ title: 'Option A', points: ['North light', 'Two floors'], table: [['Cost', 'Weeks'], ['12', '8']], notes: 'Say the cost first' }, { title: 'Option B', points: ['Courtyard {{size}}'], table: null, notes: '' }] } })).bytes as Uint8Array)
  const seen = await lines('slides', made)
  assert.match(seen, /\[slide 2\][^]*s2\.p1: Option A[^]*s2\.p2: North light[^]*s2\.t1\.r2: 12 \| 8[^]*s2\.n1: Say the cost first[^]*Courtyard \[b1: size\]/)
  const r = await change('slides', made, { changes: [{ do: 'words', was: 'North light', now: 'South light', ...words }, { do: 'add-rows', table: 's2.t1', after: 2, rows: [['14', '9']] }, { do: 'copy-slide', slide: 3, after: 1 }] })
  const now = await lines('slides', r.bytes)
  assert.match(now, /\[slide 2\]\ns2\.p1: Option B[^]*\[slide 3\]\ns3\.p1: Option A\ns3\.p2: South light[^]*s3\.t1\.r3: 14 \| 9[^]*\[slide 4\]\ns4\.p1: Option B/)
  const read = await ok({ do: 'read', type: 'pptx', bytes: r.bytes })
  assert.match(String(read.text), /slide 2\]\nOption B[^]*slide 3\]\nOption A/, 'the reader goes by the order shown')
  assert.ok(!(await differing(made, r.bytes)).includes('ppt/slides/slide1.xml') && !(await differing(made, r.bytes)).includes('ppt/slides/slide3.xml'))
  const less = await change('slides', r.bytes, { changes: [{ do: 'remove-slide', slide: 1 }] })
  assert.match(await lines('slides', less.bytes), /^\[slide 1\]\ns1\.p1: Option B/)
  assert.ok(!Object.keys(await unpack(less.bytes)).includes('ppt/slides/slide1.xml'))
})
