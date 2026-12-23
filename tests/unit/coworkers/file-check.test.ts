// A made file is read back by code. Ten files with one planted fault each: at least nine are found. Ten good files: no
// false alarm. All of them go through the real box: made, opened again by the reader, looked through.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as XLSX from 'xlsx'

import { amountOf, brokenFigures, indian } from '../../../lib/coworkers/amounts'
import { Coverage } from '../../../lib/coworkers/coverage'
import { exactLess, exactSum, exactTimes } from '../../../lib/coworkers/exact'
import { checkBook, checkDoc, checkSlides, lostLetters, nameSlips, textFaults, type DocSpec, type Layout, type SlidesSpec } from '../../../lib/coworkers/file-check'
import { Office, type Block } from '../../../lib/coworkers/office'
import { unmet, type CheckedFile, type RightWhen } from '../../../lib/coworkers/right-when'
import { areasIn, Book, Fault, type Cell, type Sheet, type Value } from '../../../lib/coworkers/sheet-math'
import { tableFaults } from '../../../lib/coworkers/table-check'
import { shaped, worked, type RawTable } from '../../../lib/coworkers/table-parts'
import { withAnswers } from '../../../lib/coworkers/tools-files'

const root = process.cwd()
const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
const ok = async (w: Parameters<Office['open']>[0]): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
type Back = { text: string; notes: string[]; pages?: number; layout?: Layout }
const make = async (type: 'word' | 'excel' | 'slides' | 'pdf', spec: unknown): Promise<Buffer> => Buffer.from((await ok({ do: 'make', type, spec })).bytes as Uint8Array)
const back = async (type: 'docx' | 'xlsx' | 'pptx' | 'pdf', bytes: Uint8Array): Promise<Back> => await ok({ do: 'read', type, bytes, layout: true }) as unknown as Back
const doc = (blocks: Block[], title = 'Fee proposal'): DocSpec => ({ title, letterhead: { top: 'Acme Architects', bottom: 'Hyderabad' }, blocks })
const word = async (s: DocSpec): Promise<string[]> => checkDoc(s, await back('docx', await make('word', s))).faults
const pdf = async (s: DocSpec): Promise<string[]> => checkDoc(s, await back('pdf', await make('pdf', s))).faults
const excel = async (sheets: Sheet[]): Promise<string[]> => checkBook(sheets, await back('xlsx', await make('excel', { sheets: withAnswers(sheets) }))).faults
const slides = async (s: SlidesSpec): Promise<string[]> => checkSlides(s, await back('pptx', await make('slides', s))).faults
const h = (text: string, level: 1 | 2 | 3 = 1): Block => ({ kind: 'heading', level, text })
const p = (text: string): Block => ({ kind: 'text', text })
const f = (formula: string): Cell => ({ formula })
const FEES = [['Item', 'Amount (₹)'], ['Survey', '1,20,000'], ['Drawings', '4,50,000'], ['Site visits', '80,000'], ['Total', '6,50,000']]

test('ten files with one planted fault each: every one is found, and named so that it can be put right', async () => {
  const found: Array<[string, string[], RegExp]> = [
    ['empty part', await word(doc([h('Scope'), p('Design of a house.'), h('Payment'), h('Time'), p('Six months.')])), /nothing under the heading "Payment"/],
    ['TBD', await word(doc([h('Scope'), p('Design of a house. Fee: TBD, to be paid monthly.')])), /left open: ".*TBD/],
    ['total missing', await word(doc([h('Fees'), { kind: 'table', rows: FEES.slice(0, 4) }])), /no row with the total/],
    ['total wrong', await pdf(doc([h('Fees'), { kind: 'table', rows: [...FEES.slice(0, 4), ['Total', '6,40,000']] }])), /says 6,40,000 .*add up to 6,50,000/],
    ['long word runs into the next cell', await pdf(doc([{ kind: 'table', rows: [['Where to look', 'What for', 'Who', 'By when', 'Note'], ['https://tenders.example/portal/documents/2026/annexure-seven-form-b.pdf', 'Annexure seven and the forms', 'Leela and Omar', '4 March', 'Print it']] }])), /lie on top of each other/],
    ['formula that fails', await excel([{ name: 'Fees', rows: [['Item', 'Qty', 'Rate', 'Amount'], ['Tiles', 10, 45, f('=B2*C2')], ['Paint', 0, 30, f('=C3/B3')], ['Total', null, null, f('=SUM(D2:D3)')]] }]), /D3 gives #DIV\/0!/],
    ['sum stops early', await excel([{ name: 'Fees', rows: [['Item', 'Amount'], ['A', 10], ['B', 20], ['C', 30], ['Total', f('=SUM(B2:B3)')]] }]), /sum in B5 stops at B3/],
    ['numbers as words', await excel([{ name: 'Fees', rows: [['Item', 'Amount'], ['A', 10], ['B', '1,200'], ['C', 30], ['Total', f('=SUM(B2:B4)')]] }]), /B3 holds "1,200" as words/],
    ['empty slide', await slides({ title: 'Options', slides: [{ title: 'Option A', points: ['North light'], table: null, notes: '' }, { title: 'Option B', points: [], table: null, notes: '' }] }), /slide 3 "Option B" is empty/],
    ['text does not fit', await slides({ title: 'Options', slides: [{ title: 'Option A', points: Array.from({ length: 12 }, (_, i) => `Point ${i + 1}: the courtyard brings light and air into every room of the house, also in the hot months, and it can be closed at night.`), table: null, notes: '' }] }), /does not fit/],
  ]
  const missed = found.filter(([, faults, what]) => !faults.some((x) => what.test(x)))
  assert.deepEqual(missed, [])
  // One fault was planted, so hardly more may be told.
  for (const [name, faults] of found) assert.ok(faults.length <= 2, `${name}: ${JSON.stringify(faults)}`)
})

test('ten good files: no false alarm', async () => {
  const good: Array<[string, string[]]> = [
    ['proposal', await word(doc([h('Scope'), h('Drawings', 2), p('Plans, sections and elevations at 1:100.'), h('Fees'), { kind: 'table', rows: FEES }, h('Signature'), p('For Acme Architects:')]))],
    ['proposal as PDF', await pdf(doc([h('Scope'), p('Plans at 1:100, 24.5 m², ₹ 12,00,000 plus 18% GST.'), h('Fees'), { kind: 'table', rows: FEES }]))],
    ['Hindi letter', await pdf(doc([h('क्षेत्र और सेवाएँ'), p('नमस्ते, कृपया क्षेत्रफल श्री प्रोजेक्ट की राशि ₹ 12,00,000 देखें। हिन्दी, र्क, ज्ञान, त्रिशूल, वर्ग मीटर।'), { kind: 'table', rows: [['कार्य', 'राशि'], ['सर्वेक्षण', '५०,०००'], ['नक्शे', '1,50,000'], ['जाँच', '10,000'], ['कुल', '2,10,000']] }], 'शुल्क प्रस्ताव'))],
    ['Hindi in Word', await word(doc([h('सेवाएँ'), p('दीवार, छत और क्‍षेत्र का विवरण।'), { kind: 'list', numbered: true, items: ['सर्वे', 'नक्शे'] }]))],
    ['table with subtotals', await word(doc([{ kind: 'table', rows: [['Work', 'Amount'], ['Civil', ''], ['Brick', '1,00,000'], ['Plaster', '50,000'], ['Subtotal', '1,50,000'], ['Paint', '20,000'], ['Doors', '30,000'], ['Subtotal', '50,000'], ['Grand total', '2,00,000']] }]))],
    ['timetable without a total', await word(doc([{ kind: 'table', rows: [['Week', 'Work', 'By'], ['1', 'Survey', 'Leela'], ['2', 'Plans', 'Omar'], ['3', 'Tender', 'Leela']] }]))],
    ['rates only', await pdf(doc([{ kind: 'table', rows: [['Item', 'Rate per m²'], ['Tiles', '1,200'], ['Paint', '90'], ['Plaster', '340']] }]))],
    ['bill in Excel', await excel([{ name: 'Bill', rows: [['No', 'Item', 'Qty', 'Rate', 'Amount'], [1, 'Bricks', 1000, 8.5, f('=C2*D2')], [2, 'Cement', 40, 390, f('=C3*D3')], [3, 'Sand', 12.5, 1850, f('=C4*D4')], [null, 'Total', null, null, f('=SUM(E2:E4)')], [null, 'GST 18%', null, null, f('=ROUND(E5*18%,2)')], [null, 'Grand total', null, null, f('=E5+E6')]] }])],
    ['two sheets', await excel([{ name: 'Rates', rows: [['Item', 'Rate'], ['Tiles', 1200], ['Paint', 90]] }, { name: 'Sum', rows: [['Item', 'Qty', 'Cost'], ['Tiles', 20, f("=B2*VLOOKUP(A2,Rates!A:B,2,FALSE)")], ['Paint', 300, f('=B3*VLOOKUP(A3,Rates!A:B,2,FALSE)')], ['Total', null, f('=SUM(C2:C3)')]] }])],
    ['slides', await slides({ title: 'Site options', slides: [{ title: 'Option A', points: ['North light', 'Two floors', 'Parking for 6 cars'], table: [['Cost', 'Weeks'], ['12 lakh', '8']], notes: 'Say the cost first' }] })],
  ]
  assert.deepEqual(good.filter(([, faults]) => faults.length > 0), [])
})

test('letters that did not arrive, a sum that begins too late, and a table too high for its slide are told', async () => {
  assert.match(checkDoc(doc([p('नमस्ते, the क्षेत्र is 200 m².')]), { text: 'Fee proposal\n□□□, the □□ is 200 m².' }).faults.join(), /did not arrive .*as in .*नमस्ते/)
  assert.match((await excel([{ name: 'Fees', rows: [['Item', 'Amount'], ['A', 10], ['B', 20], ['C', 30], ['Total', f('=SUM(B3:B4)')]] }])).join(), /sum in B5 begins at B3, but figures stand from B2/)
  const table = (n: number): string[][] => [['Item', 'Who'], ...Array.from({ length: n }, (_, i) => [`Work ${i + 1}`, i % 2 ? 'Leela' : 'Omar'])]
  assert.match((await slides({ title: 'Work', slides: [{ title: 'All of it', points: [], table: table(30), notes: '' }] })).join(), /the table on slide 2.* is cut off at the bottom/)
  assert.deepEqual(await slides({ title: 'Work', slides: [{ title: 'All of it', points: [], table: table(12), notes: '' }] }), [])
})

test('an Excel file holds its answers, so a phone and a mail preview show figures; what cannot be worked out stays open', async () => {
  const sheets: Sheet[] = [{ name: 'S', rows: [['n', 'w', 'x'], [1200.5, f('=A2*2'), f('=IF(A2>5,"yes","no")')], [0, f('=A3*2'), f('=XIRR(A2:A3)')], ['Total', f('=SUM(B2:B3)'), f('=A2>1')]] }]
  const w = XLSX.read(await make('excel', { sheets: withAnswers(sheets) }), { type: 'buffer', cellFormula: true, sheetStubs: true }).Sheets.S!
  assert.deepEqual([w.B2!.v, w.C2!.v, w.B3!.v, w.B4!.v, w.C4!.v, w.B4!.f], [2401, 'yes', 0, 2401, true, 'SUM(B2:B3)'])
  assert.equal(w.C3!.f, 'XIRR(A2:A3)')
  const again = await back('xlsx', await make('excel', { sheets: withAnswers(sheets) }))
  assert.match(again.text, /C3: \(not worked out yet\) \(=XIRR\(A2:A3\)\)/, 'no made-up answer')
  assert.match(again.text, /B3: 0 \(=A3\*2\)/)
  assert.match(checkBook(sheets, { text: 'n w x Total' }).holds, /^1 sheet: "S" 4 rows; 6 formulas, not all worked out here \(XIRR\)$/)
})

const value = (rows: Cell[][], formula: string): Value => new Book([{ name: 'S', rows: [...rows, [{ formula }]] }, { name: 'Other one', rows: [[5], [7]] }]).value('S', rows.length, 0)
test('formulas give what Excel gives', () => {
  const rows: Cell[][] = [['Tiles', 10, 45.5, true], ['Paint', 3, 90, null], ['tiles', 2, 100, 'x'], ['', null, 0.1, 0.2]]
  const cases: Array<[string, Value]> = [
    ['=1+2*3', 7], ['=(1+2)*3', 9], ['=-2^2', 4], ['=2^3^2', 64], ['=10%', 0.1], ['=200*18%', 36], ['=7/2', 3.5], ['=1-1-1', -1], ['="a"&1&TRUE', 'a1TRUE'], ['=3>2', true], ['="a"="A"', true], ['=1<>1', false],
    ['=SUM(B1:B4)', 15], ['=SUM(A1,B1)', 10], ['=SUM(B1:B2,5,C2)', 108], ['=SUM(C4,D4)', 0.3], ['=AVERAGE(B1:B3)', 5], ['=MIN(B1:B3)', 2], ['=MAX(B1:C3)', 100], ['=COUNT(A1:D4)', 8], ['=COUNTA(A1:A4)', 3], ['=COUNTBLANK(B1:B4)', 1],
    ['=SUMIF(A1:A4,"Tiles",B1:B4)', 12], ['=SUMIF(B1:B4,">2")', 13], ['=SUMIFS(C1:C4,A1:A4,"tiles",B1:B4,">5")', 45.5], ['=COUNTIF(A1:A4,"T*")', 2], ['=COUNTIFS(A1:A4,"<>Paint",B1:B4,">=2")', 2], ['=SUMPRODUCT(B1:B3,C1:C3)', 925],
    ['=ROUND(1.005,2)', 1.01], ['=ROUND(-2.5,0)', -3], ['=ROUND(1234.5,-2)', 1200], ['=ROUNDUP(1.01,0)', 2], ['=ROUNDDOWN(-1.9,0)', -1], ['=INT(-1.5)', -2], ['=MOD(-1,3)', 2], ['=ABS(-4)', 4], ['=SQRT(16)', 4], ['=CEILING(21,5)', 25], ['=FLOOR(21,5)', 20], ['=MROUND(22,5)', 20],
    ['=IF(B1>5,"big","small")', 'big'], ['=IF(TRUE,1,1/0)', 1], ['=IFERROR(1/0,"none")', 'none'], ['=IFERROR(B1,"none")', 10], ['=AND(1,TRUE)', true], ['=OR(0,FALSE)', false], ['=NOT(1)', false],
    ['=VLOOKUP("paint",A1:C4,3,FALSE)', 90], ['=INDEX(A1:C4,2,3)', 90], ['=MATCH("Paint",A1:A4,0)', 2], ['=INDEX(C1:C4,MATCH("Paint",A1:A4,0))', 90], ["=SUM('Other one'!A1:A2)", 12], ["='Other one'!A2*2", 14], ['=SUBTOTAL(9,B1:B4)', 15],
    ['=LEN("abc")', 3], ['=UPPER("ab")', 'AB'], ['=LEFT("abc",2)', 'ab'], ['=RIGHT("abc",2)', 'bc'], ['=MID("abcd",2,2)', 'bc'], ['=CONCATENATE("a","b")', 'ab'], ['=TRIM("  a  b ")', 'a b'], ['=E9', 0],
  ]
  for (const [formula, want] of cases) assert.deepEqual(value(rows, formula), want, formula)
  const faults: Array<[string, string]> = [
    ['=1/0', '#DIV/0!'], ['=AVERAGE(D2:D2)', '#DIV/0!'], ['="a"+1', '#VALUE!'], ['=SUM(Gone!A1:A2)', '#REF!'], ['=VLOOKUP("Wood",A1:C4,2,FALSE)', '#N/A'], ['=VLOOKUP("Paint",A1:C4,9,FALSE)', '#REF!'], ['=TOTL', '#NAME?'], ['=SUM(B1:B2', '#NAME?'], ['=1 2', '#NAME?'],
    ['=A5', 'circle'], ['=XNPV(1,2,3)', 'unknown'], ['=VLOOKUP("Paint",A1:C4,2)', 'unknown'], ['=IFERROR(XNPV(1),0)', 'unknown'], ['=SQRT(-1)', '#NUM!'], ['=SUM("a",B1)', '#VALUE!'],
  ]
  for (const [formula, code] of faults) { const v = value(rows, formula); assert.ok(v instanceof Fault && v.code === code, `${formula}: ${JSON.stringify(v)}`) }
  assert.deepEqual(areasIn('=SUM(A1:B2)+$C$3', 'S').map((a) => [a.r1, a.c1, a.r2, a.c2]), [[0, 0, 1, 1], [2, 2, 2, 2]])
})

test('a hostile sheet cannot hold up the program', () => {
  const rows: Cell[][] = Array.from({ length: 3000 }, (_, i) => [i, f(`=SUMPRODUCT(A1:A3000,A1:A3000)+B${i + 2}`)])
  const t = Date.now()
  new Book([{ name: 'S', rows }]).value('S', 0, 1)
  checkBook([{ name: 'S', rows }], { text: '' })
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`)
  // A long chain, as in a running balance, is worked out from its start.
  const chain: Cell[][] = Array.from({ length: 4000 }, (_, i) => (i === 0 ? [1] : [f(`=A${i}+1`)]))
  assert.deepEqual(checkBook([{ name: 'S', rows: chain }], { text: '' }).faults, [])
})

test('figures the Indian way', () => {
  const cases: Array<[string, number | null]> = [['₹ 4,50,000.00', 450000], ['Rs. 1,200/-', 1200], ['4.5 lakh', 450000], ['2 Cr', 2e7], ['(1,200)', -1200], ['-5', -5], ['12%', 12], ['१,२००', 1200], ['1,234,567', 1234567], ['12,34,567.5', 1234567.5], ['0', 0], ['1,2', null], ['12 m', null], ['', null], ['P-412', null], ['2026-01-02', null], ['1.2.3', null], ['(5', null], ['45,200.00 Cr', null], ['1.25 Cr', 12500000]]
  for (const [text, n] of cases) assert.equal(amountOf(text), n, text)
  const shown: Array<[number, string]> = [[12345678.5, '1,23,45,678.50'], [450000, '4,50,000'], [999, '999'], [1000, '1,000'], [-1234.5, '-1,234.50'], [0, '0'], [-0.001, '0.00']]
  for (const [n, s] of shown) assert.equal(indian(n), s)
  for (const fine of ['₹ 12,34,567 and 1,234,567', 'pages 1,2,3', 'rooms 10,20,30', 'clause 4.2.1', 'IS 456:2000', '01/02/2026', '+91 40,1234']) assert.deepEqual(brokenFigures(fine), [], fine)
  for (const bad of ['₹ 1,00,00', 'a fee of 45,00,00,00 in all, or 12,3456,789', '₹ 5.00.00']) assert.ok(brokenFigures(bad).length > 0, bad)
  assert.equal(exactSum(Array.from({ length: 10 }, () => 0.1)), 1)
  assert.equal(exactSum([1e15, 0.01, -1e15]), 0.01)
  assert.equal(exactTimes(1.1, 1.1), 1.21)
  assert.equal(exactTimes(-0.07, 100), -7)
  assert.equal(exactLess(0.3, 0.1), 0.2)
  assert.equal(exactSum([]), 0)
})

test('tables: totals, discounts, rounding, rows cut short, numbers left out', () => {
  const t = (...rows: string[][]): string[] => tableFaults(rows, 'the table')
  const head = ['Item', 'Amount']
  assert.deepEqual(t(head, ['A', '100'], ['B', '200'], ['Less: discount', '50'], ['Total', '250']), [], 'a discount is taken off')
  assert.deepEqual(t(head, ['A', '33.33'], ['B', '33.33'], ['C', '33.33'], ['Total', '100']), [], 'rounding is no fault')
  assert.match(t(head, ['A', '100'], ['B', '200'], ['C', '5'], ['Total', '310']).join(), /says 310 under "Amount", but the rows add up to 305/)
  assert.deepEqual(t(['Item', 'Rate', 'Amount'], ['A', '10', '100'], ['B', '20', '200'], ['Total', '15', '300']), [], 'rates are never added up')
  assert.match(t(head, ['A', '100'], ['B', '200'], ['Total', '']).join(), /"Total" of the table holds no figure/)
  assert.match(t(['कार्य', 'राशि'], ['क', '100'], ['ख', '200'], ['कुल', '400']).join(), /add up to 300/)
  assert.match(t(['No', 'Item', 'By'], ['1', 'A', 'x'], ['2', 'B', 'y'], ['3', 'C', 'z'], ['5', 'D', 'w']).join(), /jump from 3 to 5/)
  assert.match(t(['Item', 'By', 'When'], ['A', 'x', 'May'], ['B', 'y', 'May'], ['C', 'z', 'June'], ['D', '', '']).join(), /breaks off/)
  assert.match(t(['Item', 'By', 'When'], ['A', 'x', 'May'], ['B', 'y', 'May'], ['C', 'z', 'June'], ['D', 'z', ''], ['E', 'z', 'July']).join(), /"D" has nothing under "When"/)
  assert.match(t(['Item', 'By']).join(), /nothing under it/)
})

test('a PDF is read with its cells apart, and words that belong together stay together', async () => {
  const s = doc([p('A plain sentence with कृपया क्षेत्रफल and 24.5 m² in it.'), { kind: 'table', rows: [['Qty', 'Rate', 'Amount'], ['10', '450', '4,500'], ['3', '90', '270'], ['Total', '', '4,770']] }])
  const { text } = await back('pdf', await make('pdf', s))
  assert.match(text, /Qty \| Rate \| Amount\n10 \| 450 \| 4,500\n3 \| 90 \| 270/)
  assert.match(text, /A plain sentence with कृपया क्षेत्रफल and 24\.5 m² in it\./)
})

test('left open, lost letters, names spelled another way', () => {
  for (const open of ['Fee: TBD', 'by [Name]', 'to {{client}}', 'Lorem ipsum dolor', 'value undefined', '₹ ____', 'call XXXX', 'on dd/mm/yyyy', 'what???', 'to be confirmed', 'see #REF!', 'a \uFFFD b']) assert.ok(textFaults(open).length > 0, open)
  for (const fine of ['The name of the client', 'Size XXL', 'size XX', '[page 3]', 'see [1]', 'undefinedness', 'Is it so?', 'a < b and b > c', 'Schedule [A]', 'Nanda', 'The boundary to be decided by survey was fixed.'.replace('to be decided by survey ', '')]) assert.deepEqual(textFaults(fine), [], fine)
  assert.deepEqual(lostLetters('सेटबैक → 3 मी', 'सेटबैक \uFFFD 3 मी'), [])
  assert.deepEqual(lostLetters('सेटबैक', '□□□□'), [...new Set('सेटबैक')])
  const papers = 'Owner: Leela Kothari, plot P-412, Banjara Hills. The architects Mehrotra and Sons.'
  assert.deepEqual(nameSlips('For Leela Kothri, plot P-421', papers), ['"Kothri" is spelled "Kothari" in the papers of this job', '"P-421" is spelled "P-412" in the papers of this job'])
  assert.deepEqual(nameSlips('For Leela Kothari, plot P-412. Kitchen and Hall. Dear Architect, the Owners agree.', papers), [])
  // The papers name two people with nearly the same name: writing one of them right is no slip.
  assert.deepEqual(nameSlips('For Kavita Sharma', 'Kavita Sharma, and on the other side Ravi Sharna.'), [])
  // Both plots stand in the new file: it speaks of two.
  assert.deepEqual(nameSlips('Plot P-412 and plot P-421', papers), [])
})

test('"it is right when": counted by code, with the reason when it is not', async () => {
  const spec = doc([h('A. Scope'), p('Plot P-412 for Leela.'), h('B. Fees'), { kind: 'table', rows: FEES }, h('सेवाएँ'), p('क्षेत्रफल और राशि')])
  const file = async (id: string, name: string, kind: 'word' | 'pdf', s: DocSpec): Promise<CheckedFile> => {
    const [bytes, type] = [await make(kind, s), kind === 'word' ? 'docx' as const : 'pdf' as const]
    return { id, name, type, text: (await back(type, bytes)).text, tables: worked((await ok({ do: 'tables', type, bytes })).tables as RawTable[]).flatMap((t) => shaped(t) ?? []) }
  }
  const files = [await file('f2', 'Offer.docx', 'word', doc([p('old, TBD')])), await file('f3', 'Offer.docx', 'word', spec), await file('f4', 'Offer.pdf', 'pdf', spec)]
  const good = (name: string): RightWhen[] => [
    { is: 'there', file: name }, { is: 'headings', file: name, all: ['Scope', 'Fees', 'सेवाएँ'] }, { is: 'has', file: name, all: ['P-412', '4,50,000', 'Leela', 'क्षेत्रफल'] }, { is: 'nothing-open', file: name },
    { is: 'sum', file: name, column: 'Amount', equals: null }, { is: 'sum', file: name, column: 'amount', equals: 650000 },
  ]
  for (const name of ['Offer.docx', 'f4', 'offer.pdf', 'f3']) assert.deepEqual(unmet(good(name), files), [], name)
  assert.deepEqual(unmet([{ is: 'pages', file: 'f4', least: 1, most: 1 }], files), [])
  const bad: Array<[RightWhen, RegExp]> = [
    [{ is: 'there', file: 'Bill.xlsx' }, /there is no file "Bill.xlsx"/], [{ is: 'headings', file: 'f3', all: ['Scope', 'Time'] }, /^f3 Offer.docx: the heading "Time" is missing$/], [{ is: 'headings', file: 'f3', all: ['Leela'] }, /missing/],
    [{ is: 'has', file: 'f3', all: ['P-41'] }, /"P-41" does not stand in it/], [{ is: 'has', file: 'f4', all: ['50,000'] }, /does not stand/], [{ is: 'nothing-open', file: 'f2' }, /TBD/],
    [{ is: 'sum', file: 'f3', column: 'Amount', equals: 640000 }, /adds up to 6,50,000, not to 6,40,000/], [{ is: 'sum', file: 'f3', column: 'Rate', equals: 1 }, /no table has the column "Rate"/],
    [{ is: 'pages', file: 'f4', least: 2, most: null }, /it has 1 page.*at least 2/], [{ is: 'pages', file: 'f3', least: 1, most: 1 }, /cannot be counted/],
  ]
  for (const [c, why] of bad) { const u = unmet([c], files); assert.equal(u.length, 1, JSON.stringify([c, u])); assert.match(u[0]!, why) }
})

test('made and never looked at since: counted by the program', () => {
  const c = new Coverage()
  assert.equal(c.unseen(), null)
  c.take({ made: [{ id: 'f3', name: 'Offer.docx' }] }, 't1c0')
  assert.equal(c.unseen(), 'Made and never looked at since: f3 Offer.docx.')
  assert.equal(c.lookedAt('f3'), false)
  c.take({ opened: [{ id: 'f3', name: 'Offer.docx' }] }, 't2c0')
  assert.equal(c.lookedAt('F3'), true)
  assert.equal(c.unseen(), null)
  // Changed after the look: a new file of the same name.
  c.take({ made: [{ id: 'f4', name: 'offer.docx' }] }, 't3c0')
  assert.equal(c.unseen(), 'Made and never looked at since: f4 offer.docx.')
  c.take({ checked: ['f4'] }, 't4c0')
  assert.equal(c.unseen(), null)
  // A part that went into another file is not asked for; the whole is.
  c.take({ made: [{ id: 'f5', name: 'a.pdf' }] }, 't5c0')
  c.take({ made: [{ id: 'f6', name: 'all.pdf', outOf: ['f5'] }] }, 't6c0')
  assert.equal(c.unseen(), 'Made and never looked at since: f6 all.pdf.')
  assert.equal(c.line(true), null, 'the person is not told about it as a file that was left out')
})
