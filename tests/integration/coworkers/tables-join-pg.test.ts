// "Put our rates next to their bill and tell me what we have no rate for": two tables joined, a column worked out, and
// average, smallest and largest, through the tool and the gate.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { rounded } from '../../../lib/coworkers/exact'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { tableTools } from '../../../lib/coworkers/tools-tables'
import { asha, filesLab, type FilesLab } from './files-lab'
import { skip } from './harness'

let l: FilesLab
before(async () => { if (!skip) l = await filesLab((db, office) => [...fileTools({ db, office }), ...tableTools({ db, office })]) })
after(async () => { if (!skip) await l.t.close() })
interface Opened { table: string; columns: string[]; rows: number; first: unknown[][] }
interface Join extends Opened { matched: number; leftAlone: Array<{ row: number; key: string; near?: string }>; rightAlone: Array<{ row: number; key: string; near?: string }>; manyRight: Array<{ key: string; rows: number[] }>; usedTwice: Array<{ key: string; times: number }> }
const BILL = 'Code,Item,Qty\n101,Cement OPC,100\n102,ईंट Brick,2000\n12 mm bar,Steel bar,3.5\n205,Paint,40\n101,Cement for plaster,20\n900,Glass,\n,No code,1\nTotal,,2164.5\n'
const RATES = 'Item no,Item,Rate\n101,Cement,"Rs 380"\n102,Brick,8.55\n102,Brick first class,9.10\n205,Paint,310.335\n12mm-bar,Bar,61000\n777,Sand,1500\nTotal,,62500\n'
const open = async (job: string, file: string): Promise<string> => (await l.done<Opened[]>(asha, job, 'tables.open', { file, only: null }))[0]!.table
const start = async (): Promise<{ job: string; bill: string; rates: string }> => {
  const job = await l.begin(asha, [await l.put(asha, 'Bill.csv', BILL), await l.put(asha, 'Our rates.csv', RATES)])
  return { job, bill: await open(job, 'f1'), rates: await open(job, 'f2') }
}
const row = async (job: string, table: string, item: string): Promise<unknown[]> => (await l.done<{ rows: unknown[][] }>(asha, job, 'tables.find', { table, where: [{ column: 'Item', is: 'equals', value: item }], columns: [], sort: null, from: 0 })).rows[0]!

test('joined by the code: rates next to the items; no partner, two that differ and a look-alike are listed, nothing is guessed', { skip }, async () => {
  const { job, bill, rates } = await start()
  const j = await l.done<Join>(asha, job, 'tables.join', { left: bill, right: rates, on: [{ left: 'Code', right: 'Item no' }], bring: ['Rate', 'Item'], only_matched: false })
  assert.deepEqual([j.columns, j.rows, j.matched], [['Code', 'Item', 'Qty', 'Rate', 'Item (2)'], 7, 3])
  assert.deepEqual(j.leftAlone.map((x) => [x.key, x.near]), [['12 mm bar', '12mm-bar'], ['900', undefined], ['(empty)', undefined]])
  assert.deepEqual(j.rightAlone.map((x) => [x.key, x.near]), [['12mm-bar', '12 mm bar'], ['777', undefined]])
  assert.deepEqual(j.manyRight, [{ key: '102', rows: [3, 4] }])
  assert.deepEqual(j.usedTwice, [{ key: '101', times: 2 }])
  assert.deepEqual((await row(job, j.table, 'Cement OPC')).slice(1), ['101', 'Cement OPC', '100', 'Rs 380', 'Cement'])
  assert.deepEqual((await row(job, j.table, 'ईंट Brick')).slice(1), ['102', 'ईंट Brick', '2000', null, null], 'two rates that differ: none is taken')
  const few = await l.done<Join>(asha, job, 'tables.join', { left: bill, right: rates, on: [{ left: 'Code', right: 'Item no' }], bring: ['Rate'], only_matched: true })
  assert.equal(few.rows, 3)
  assert.match(await l.failed(asha, job, 'tables.join', { left: bill, right: rates, on: [{ left: 'Item', right: 'Rate' }], bring: [], only_matched: false }), /no-row-has-a-partner/)
  assert.match(await l.failed(asha, job, 'tables.join', { left: bill, right: rates, on: [{ left: 'Code', right: 'Nr' }], bring: [], only_matched: false }), /no-such-column[^]*Item no/)
})

test('a column worked out exactly, chained; empty cells, words and a division by nothing stay empty and are told', { skip }, async () => {
  const { job, bill, rates } = await start()
  const j = await l.done<Join>(asha, job, 'tables.join', { left: bill, right: rates, on: [{ left: 'Code', right: 'Item no' }], bring: ['Rate'], only_matched: false })
  const amount = await l.done<Opened & { filled: number; left: Array<{ row: number; why: string }> }>(asha, job, 'tables.column', { table: j.table, name: 'Amount', first: 'Qty', way: 'times', second: 'Rate', round: 2 })
  assert.equal(amount.filled, 3)
  assert.deepEqual(amount.left.map((x) => x.why), ['"Rate" holds nothing', '"Rate" holds nothing', '"Qty" holds nothing', '"Rate" holds nothing'])
  assert.equal((await row(job, amount.table, 'Cement OPC')).at(-1), 38000)
  assert.equal((await row(job, amount.table, 'Paint')).at(-1), 12413.4)
  const tax = await l.done<Opened>(asha, job, 'tables.column', { table: amount.table, name: 'With tax', first: 'Amount', way: 'plus percent', second: 18, round: 2 })
  assert.equal((await row(job, tax.table, 'Paint')).at(-1), 14647.81)
  const over = await l.done<{ left: Array<{ why: string }> }>(asha, job, 'tables.column', { table: bill, name: 'Per', first: 'Qty', way: 'divided by', second: 0, round: null })
  assert.match(over.left[0]!.why, /division by 0/)
  assert.match(await l.failed(asha, job, 'tables.column', { table: bill, name: 'qty', first: 'Qty', way: 'times', second: 2, round: null }), /a-column-with-this-name-is-there/)
  assert.match(await l.failed(asha, job, 'tables.column', { table: bill, name: 'x', first: 1, way: 'times', second: 2, round: null }), /one of the two must be a column/)
  // The total row of the file gets no figure of its own, so nothing is counted twice.
  const twice = await l.done<Opened>(asha, job, 'tables.column', { table: bill, name: 'Twice', first: 'Qty', way: 'times', second: 2, round: null })
  const total = await l.done<{ rows: unknown[][] }>(asha, job, 'tables.find', { table: twice.table, where: [{ column: 'Code', is: 'equals', value: 'Total' }], columns: [], sort: null, from: 0 })
  assert.deepEqual([total.rows.length, total.rows[0]!.at(-1)], [1, null])
  assert.equal((await l.done<{ sums: Array<{ sum: number }> }>(asha, job, 'tables.sum', { table: twice.table, columns: ['Twice'], where: [], by: null })).sums[0]!.sum, 4329)
})

test('average, smallest and largest, for all rows and for each group', { skip }, async () => {
  const { job, rates } = await start()
  type Sum = { sums: Array<{ average: number; least: { value: number; row: number }; most: { value: number; row: number } }>; groups?: Array<{ group: string; sums: Array<{ average: number; least: number; most: number }> }> }
  const s = await l.done<Sum>(asha, job, 'tables.sum', { table: rates, columns: ['Rate'], where: [{ column: 'Item', is: 'has', value: 'brick' }], by: 'Item no' })
  assert.deepEqual([s.sums[0]!.average, s.sums[0]!.least, s.sums[0]!.most], [8.83, { value: 8.55, row: 3 }, { value: 9.1, row: 4 }])
  assert.deepEqual(s.groups!.map((g) => [g.sums[0]!.average, g.sums[0]!.least, g.sums[0]!.most]), [[8.83, 8.55, 9.1]])
  const none = await l.done<Sum>(asha, job, 'tables.sum', { table: rates, columns: ['Rate'], where: [{ column: 'Item', is: 'equals', value: 'nothing' }], by: null })
  assert.deepEqual([none.sums[0]!.average, none.sums[0]!.least], [null, null])
})

test('half a paisa goes up, also below zero and where the computer number is a hair too small', () => {
  assert.deepEqual([rounded(1.005, 2), rounded(-1.005, 2), rounded(2.5, 0), rounded(1e-7, 2), rounded(123456789.125, 2), rounded(1e21, 2)], [1.01, -1.01, 3, 0, 123456789.13, 1e21])
})
