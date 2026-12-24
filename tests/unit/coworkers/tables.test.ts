// Tables out of real files and the work on them: exact over any number of rows, checked against a second, separate count.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as XLSX from 'xlsx'

import { checkBook } from '../../../lib/coworkers/file-check'
import { Office, type OfficeWork } from '../../../lib/coworkers/office'
import { bookOf } from '../../../lib/coworkers/table-book'
import { columnAt, shaped, worked, type RawTable, type Table, type Value } from '../../../lib/coworkers/table-parts'
import { addUp, compared, looked, matching, NoColumn, sorted, stacked } from '../../../lib/coworkers/table-work'
import { unitOf } from '../../../lib/coworkers/units'

const root = process.cwd()
const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
type Kind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt'
const tables = async (type: Kind, bytes: Uint8Array): Promise<Table[]> => worked((await ok({ do: 'tables', type, bytes })).tables as RawTable[]).flatMap((t) => shaped(t) ?? [])
const make = async (type: 'word' | 'excel' | 'slides' | 'pdf', spec: unknown): Promise<Buffer> => Buffer.from((await ok({ do: 'make', type, spec })).bytes as Uint8Array)
const T = (columns: string[], ...rows: Value[][]): Table => ({ name: 't', columns, rows: rows.map((cells, i) => ({ at: i + 2, cells })), notes: [] })
const cells = (t: Table): Value[][] => t.rows.map((r) => r.cells)

const BILL = [['Item', 'Unit', 'Qty', 'Rate', 'Amount'], ['Brick work', 'cum', '12.5', '6,400', '80,000'], ['Plaster', 'sqm', '340', '310.50', '1,05,570'], ['Total', '', '', '', '1,85,570']]

test('the same bill comes out of Word, PDF, slides, CSV and a text table', async () => {
  const block = { kind: 'table', rows: BILL }
  const doc = { title: 'Quote', letterhead: null, blocks: [{ kind: 'heading', level: 1, text: 'Civil work' }, { kind: 'text', text: 'Our best price for the villa is given in this table.' }, block] }
  const quote = (c: string): string => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)
  const got: Array<[string, Table[]]> = [
    ['docx', await tables('docx', await make('word', doc))], ['pdf', await tables('pdf', await make('pdf', doc))], ['pptx', await tables('pptx', await make('slides', { title: 'Q', slides: [{ title: 'Civil', points: [], table: BILL, notes: '' }] }))],
    ['csv', await tables('txt', Buffer.from(BILL.map((r) => r.map(quote).join(',')).join('\r\n')))], ['tabs', await tables('txt', Buffer.from(BILL.map((r) => r.join('\t')).join('\n')))], ['pipes', await tables('txt', Buffer.from(`Hello\n\n| ${BILL[0]!.join(' | ')} |\n|---|---|---|---|---|\n${BILL.slice(1).map((r) => `| ${r.join(' | ')} |`).join('\n')}\n\nBye`))],
  ]
  for (const [kind, found] of got) {
    assert.equal(found.length, 1, kind)
    assert.deepEqual([found[0]!.columns, ...cells(found[0]!)], BILL.map((r) => r.map((c) => c || (r === BILL[0] ? c : null))), kind)
  }
  assert.match(got[0]![1][0]!.name, /Civil work/)
})

test('Excel: the names of the columns are found under a title, numbers are exact, dates are dates, formulas give their answers', async () => {
  const w = XLSX.utils.book_new()
  const s = XLSX.utils.aoa_to_sheet([['Villa Kothari'], ['Bill of quantities', null, null, 'March'], [], ['No', 'Item', 'Qty', 'Rate', 'Amount', 'By'], [1, 'Tiles', 10.125, 1200.333, null, new Date(Date.UTC(2026, 2, 4))], [2, 'Paint', 3, 90, null, null], [null, 'Total', null, null, null, null]], { cellDates: false })
  s.E5 = { t: 'n', f: 'C5*D5', v: 12153.371625 }
  s.D5!.z = '#,##0' // shown as 1,200 and still 1200.333
  s.E6 = { t: 'n', f: 'C6*D6' }
  s.E7 = { t: 'n', f: 'SUM(E5:E6)' }
  XLSX.utils.book_append_sheet(w, s, 'BOQ')
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([['x', 'y'], [1, 2]]), 'Secret')
  w.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] }
  const bytes = XLSX.write(w, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const [t] = await tables('xlsx', bytes)
  assert.deepEqual(t!.columns, ['No', 'Item', 'Qty', 'Rate', 'Amount', 'By'])
  assert.deepEqual(t!.rows.map((r) => r.at), [5, 6, 7])
  assert.deepEqual(cells(t!), [[1, 'Tiles', 10.125, 1200.333, 12153.371625, '2026-03-04'], [2, 'Paint', 3, 90, 270, null], [null, 'Total', null, null, 12423.371625, null]])
  assert.equal(((await ok({ do: 'tables', type: 'xlsx', bytes })).tables as RawTable[])[1]!.hidden, true)
})

test('a table that goes over many pages of a PDF stays one table, and a file without a table says so', async () => {
  const rows = [['No', 'Item', 'Amount'], ...Array.from({ length: 130 }, (_, i) => [String(i + 1), `Item number ${i + 1} of the works`, String((i + 1) * 100)])]
  const [t, ...more] = await tables('pdf', await make('pdf', { title: '', letterhead: { top: 'Acme Architects', bottom: 'Hyderabad' }, blocks: [{ kind: 'table', rows }] }))
  assert.equal(more.length, 0)
  assert.deepEqual([t!.columns, ...cells(t!)], rows)
  assert.deepEqual(await tables('pdf', await make('pdf', { title: 'Letter', letterhead: null, blocks: [{ kind: 'text', text: 'Dear client,\nthank you.\nYours' }] })), [])
  assert.deepEqual(await tables('txt', Buffer.from('Dear client,\nthank you.')), [])
})

test('adding up is exact, leaves total rows out, and names what is no figure', () => {
  const rows: Value[][] = Array.from({ length: 10_000 }, (_, i) => [`Item ${i}`, i % 3 === 0 ? 'Asha Traders' : 'Bose & Co', 0.1])
  const big = T(['Item', 'From', 'Amount'], ...rows, ['Grand total', null, 1000])
  const r = addUp(big, ['Amount'], [], 'From')
  assert.deepEqual([r.rows, r.sums[0]!.sum, r.sums[0]!.shown, r.sums[0]!.counted, r.totalRowsLeftOut], [10_000, 1000, '1,000', 10_000, [10_002]])
  assert.deepEqual(r.groups, [{ group: 'Asha Traders', rows: 3334, sums: [{ column: 'Amount', sum: 333.4, shown: '333.40', average: 0.1, least: 0.1, most: 0.1 }] }, { group: 'Bose & Co', rows: 6666, sums: [{ column: 'Amount', sum: 666.6, shown: '666.60', average: 0.1, least: 0.1, most: 0.1 }] }])
  const odd = T(['Item', 'Amount (₹)'], ['A', '₹ 1,00,000'], ['B', 'as per actual'], ['C', '4.5 lakh'], ['D', null], ['E', '(5,000)'])
  const s = addUp(odd, ['amount'], [], null).sums[0]!
  assert.deepEqual([s.sum, s.shown, s.counted, s.notFigures], [545000, '5,45,000', 3, [{ row: 3, text: 'as per actual' }]])
  assert.equal(addUp(odd, ['amount'], [{ column: 'Amount', is: 'more', value: '1 lakh' }], null).sums[0]!.sum, 450000)
  assert.throws(() => addUp(odd, ['Rate'], [], null), (e: Error) => e instanceof NoColumn && e.there.join() === 'Item,Amount (₹)')
})

test('finding rows: every kind of condition, sorting with empty cells last, columns by the name people use', () => {
  const t = T(['Item no', 'Description of item', 'Rate'], [1, 'Teak door', 100], [2, 'teak window', null], [3, 'Steel gate', '1,200'], [4, 'सागौन दरवाज़ा', 90])
  const ids = (w: Parameters<typeof matching>[1]): Value[] => matching(t, w).map((r) => r.cells[0]!)
  assert.deepEqual(ids([{ column: 'Description', is: 'has', value: 'TEAK' }]), [1, 2])
  assert.deepEqual(ids([{ column: 'rate', is: 'more', value: 95 }]), [1, 3])
  assert.deepEqual(ids([{ column: 'rate', is: 'less', value: '1,000' }]), [1, 4])
  assert.deepEqual(ids([{ column: 'rate', is: 'equals', value: 1200 }]), [3])
  assert.deepEqual(ids([{ column: 'rate', is: 'not', value: 1200 }]), [1, 2, 4])
  assert.deepEqual(ids([{ column: 'rate', is: 'empty', value: null }]), [2])
  assert.deepEqual(ids([{ column: 'rate', is: 'filled', value: null }, { column: 'Item no', is: 'more', value: 1 }]), [3, 4])
  assert.deepEqual(ids([{ column: 'Description', is: 'has', value: 'सागौन' }]), [4])
  assert.deepEqual(sorted(t, t.rows, { column: 'Rate', down: true }).map((r) => r.cells[0]), [3, 1, 4, 2])
  assert.deepEqual(sorted(t, t.rows, { column: 'Rate', down: false }).map((r) => r.cells[0]), [4, 1, 3, 2])
  assert.equal(columnAt(['Rate (₹)', 'Rate in words'], 'rate'), -1, 'two fit, so none is taken')
  assert.equal(columnAt(['Unit rate', 'Unit'], 'unit'), 1)
})

test('two versions: what came, what went, what changed and by how much', () => {
  const a = T(['Item no', 'Item', 'Qty', 'Amount'], ['1.1', 'Tiles', 10, '4,500'], ['1.2', 'Paint', 5, 500], ['1.3', 'Doors', 2, 9000], ['1.4', 'Locks', 2, 100], ['1.4', 'Locks', 3, 150], ['', 'Total', '', 14250])
  const b = T(['Item no', 'Item', 'Qty', 'Amount'], ['1.1', 'Tiles', '10', 4500], ['1.3', 'Doors', 3, 13500.5], ['1.5', 'Glass', 1, 800], ['1.4', 'Locks', 2, 100], ['1.4', 'Locks', 3, 150], ['', 'Total', '', 19050.5])
  const c = compared(a, b, ['Item no'], [])
  assert.equal(c.same, 3)
  assert.deepEqual(c.changed, [{ key: '1.3', row: 3, column: 'Qty', before: 2, after: 3, difference: 1 }, { key: '1.3', row: 3, column: 'Amount', before: 9000, after: 13500.5, difference: 4500.5 }])
  assert.deepEqual([c.added, c.gone, c.twice], [[{ key: '1.5', row: 4 }], [{ key: '1.2', row: 3 }], ['1.4']])
  assert.deepEqual(c.sums, [{ column: 'Qty', before: '22', after: '19', difference: '-3' }, { column: 'Amount', before: '14,250', after: '19,050.50', difference: '4,800.50' }])
})

test('checks of a bill: figures, units, two rates for one item, missing parts, the total', () => {
  const t = T(['Item', 'Unit', 'Qty', 'Rate', 'Amount'], ['Tiles', 'sqm', 10, 450, 4500], ['Paint', 'Sq.M', 5, 90, 540], ['Wood', 'cft', 3, 1000, 3000], ['tiles', 'sft', 10, 45, 450], ['Doors', 'nos', 2, 'QRO', null], ['Locks', '', 4, 10, 40], ['Paint', 'm²', 1, 95, 95], ['Glass', 'sqm', 2.335, 1200, 2802], ['Nails', 'kg', 10, 4, 41], ['Total', '', '', '', 11000])
  const { wrong, units } = looked(t, { item: 'Item', unit: 'Unit', quantity: 'Qty', rate: 'Rate', amount: 'Amount' })
  assert.deepEqual(wrong, [
    { row: 3, what: '5 × 90 is 450, but the amount says 540' }, { row: 5, what: 'the same item is in m² in row 2 and in sq ft here' }, { row: 6, what: 'there is a quantity but no rate: it says "QRO"' },
    { row: 7, what: 'there is a quantity but no unit' }, { row: 8, what: 'the same item has the rate 90 in row 3 and 95 here' }, { row: 10, what: '10 × 4 is 40, but the amount says 41' }, { row: 11, what: 'the total says 11,000, but the rows add up to 11,468' },
  ])
  assert.deepEqual(units[0], { unit: 'm²', written: ['sqm', 'Sq.M', 'm²'], rows: 4 })
  for (const [w, u] of [['Sq. Mtr.', 'm²'], ['SFT', 'sq ft'], ['Cu.M.', 'm³'], ['R.M.T', 'm'], ['वर्ग मीटर', 'm²'], ['per sqm', 'm²'], ['L.S.', 'lump sum'], ['Nos.', 'no.']] as const) assert.equal(unitOf(w), u, w)
  assert.equal(unitOf('truck'), null)
})

test('Excel with live formulas: a changed rate changes the total; what the paper says otherwise is kept and named', async () => {
  const t = T(['From', 'Item', 'Qty', 'Rate', 'Amount', 'GST'], ['Asha Traders', 'Tiles', '10', '1,200.50', '12,005', '18%'], ['Bose & Co', 'Paint', '3', '90', '300', '18%'], ['Asha Traders', 'Glass', '2', '7,50,000', null, '5%'], ['', 'Total', null, null, '99', null])
  const { sheets, styled, notes } = bookOf([{ table: t, name: "Asha's list", columns: [], amount: { quantity: 'Qty', rate: 'Rate', amount: 'Amount' }, totals: ['Amount'], by: 'From' }])
  assert.deepEqual(sheets[0]!.rows, [['From', 'Item', 'Qty', 'Rate', 'Amount', 'GST'], ['Asha Traders', 'Tiles', 10, 1200.5, { formula: '=C2*D2' }, '18%'], ['Bose & Co', 'Paint', 3, 90, 300, '18%'], ['Asha Traders', 'Glass', 2, 750000, { formula: '=C4*D4' }, '5%'], ['Total', null, null, null, { formula: '=SUM(E2:E4)' }, null]])
  assert.equal(sheets[1]!.name, "Asha's list by From")
  assert.deepEqual(sheets[1]!.rows.slice(1), [['Asha Traders', { formula: "=SUMIF('Asha''s list'!$A$2:$A$4,A2,'Asha''s list'!$E$2:$E$4)" }], ['Bose & Co', { formula: "=SUMIF('Asha''s list'!$A$2:$A$4,A3,'Asha''s list'!$E$2:$E$4)" }], ['Total', { formula: '=SUM(B2:B3)' }]])
  assert.match(notes.join('\n'), /old total rows were left out[^]*in row 3 the amount is not quantity × rate/)
  assert.deepEqual(checkBook(sheets, { text: sheets.flatMap((s) => s.rows.flat()).join(' ') }).faults, [])
  assert.ok(styled.has('0 1 4') && styled.has('1 1 1') && !styled.has('0 1 2'))
})

test('several quotes under one another, each with its own names for the columns', () => {
  const a = T(['Item', 'Price'], ['Tiles', 100], ['Total', 100])
  const b = T(['Description', 'Amount'], ['Paint', '2,000'])
  const s = stacked([{ table: a, as: 'Asha Traders' }, { table: b, as: 'Bose & Co' }], [{ name: 'Item', from: ['Description'] }, { name: 'Amount', from: ['Price'] }, { name: 'Unit', from: [] }])
  assert.deepEqual([s.columns, ...cells(s)], [['From', 'Item', 'Amount', 'Unit'], ['Asha Traders', 'Tiles', 100, null], ['Bose & Co', 'Paint', '2,000', null]])
  assert.match(s.notes.join('\n'), /Left out of "Asha Traders"[^]*"Asha Traders" has no column "Unit"|"Asha Traders" has no column "Unit"[^]*Left out/)
})

test('"MT" is no metre and "cumec" is no volume: what is not sure stays as it is written', () => {
  assert.deepEqual(['MT', 'cumec', 'M.Ton', 'Sq. M', 'S.Ft', 'प्रति वर्ग मीटर'].map(unitOf).slice(0, 5), [null, null, 'tonne', 'm²', 'sq ft'])
  const t = T(['Item', 'Unit', 'Qty', 'Rate'], ['Steel', 'MT', 2, 60000], ['Steel', 'm', 3, 60000])
  assert.match(looked(t, { item: 'Item', unit: 'Unit', quantity: 'Qty', rate: 'Rate', amount: null }).wrong[0]!.what, /in mt in row 2 and in m here/)
})
