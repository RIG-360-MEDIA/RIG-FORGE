import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { heldBack, isTrying } from '../../../lib/coworkers/job-mode'
import { counted, matching, sorted, type LiveRow, type Test } from '../../../lib/coworkers/register-find'
import { fittingRegisters, registerNote } from '../../../lib/coworkers/register-offer'
import { planOf, readRows, type PutAsk, type Standing } from '../../../lib/coworkers/register-plan'
import { sheetNameOf, sheetOf } from '../../../lib/coworkers/register-sheet'
import { columnTrouble, type RegisterLine } from '../../../lib/coworkers/register-store'
import { standingNote } from '../../../lib/coworkers/standing'
import { changeLine } from '../../../lib/coworkers/register-card'
import { dayOf, keyOf, plainKey, readCell, shown, type Cell, type Column, type Kind } from '../../../lib/coworkers/register-values'

const TENDERS: Column[] = [
  { name: 'Tender no', kind: 'text', key: true }, { name: 'Name', kind: 'text', key: false }, { name: 'Value', kind: 'money', key: false },
  { name: 'Last date', kind: 'date', key: false }, { name: 'Applied', kind: 'yes/no', key: false }, { name: 'Page', kind: 'link', key: false },
]
const value = (kind: Kind, v: Cell): Cell | 'BAD' => { const r = readCell(kind, v); return r.ok ? r.value : 'BAD' }

test('dates are read the Indian way, day before month, and a day that does not exist is refused', () => {
  const same: Array<[string, string | null]> = [
    ['31-03-2027', '2027-03-31'], ['31/3/2027', '2027-03-31'], ['31.03.27', '2027-03-31'], ['5-6-2027', '2027-06-05'], ['2027-03-31', '2027-03-31'], ['31 March 2027', '2027-03-31'], ['31st Mar, 2027', '2027-03-31'], ['March 31, 2027', '2027-03-31'],
    ['१२-०३-२०२७', '2027-03-12'], ['12 मार्च 2027', '2027-03-12'], ['31-03-2027 15:00', '2027-03-31 15:00'], ['31-03-2027, 3 pm', '2027-03-31 15:00'], ['31 March 2027 upto 3.30 PM', '2027-03-31 15:30'], ['31-03-2027 12 am', '2027-03-31 00:00'],
    ['2027-03-31T18:30:00Z', '2027-04-01 00:00'],
    ['31-02-2027', null], ['29-02-2027', null], ['29-02-2028', '2028-02-29'], ['13-13-2027', null], ['soon', null], ['31-03', null], ['31-03-2027 or later', null], ['31-03-2027 25:00', null], ['12 Marble 2027', null],
  ]
  for (const [text, day] of same) assert.equal(dayOf(text), day, text)
  assert.equal(shown('date', '2027-03-31 15:00'), '31-03-2027 15:00')
})

test('each kind of column takes what it can hold, and says what does not fit', () => {
  assert.deepEqual([value('money', '₹ 2,50,000'), value('money', '2.5 lakh'), value('money', '1.2 crore'), value('money', '१२,००,०००'), value('money', 0), value('money', 'nil'), value('money', 'about ten')], [250000, 250000, 12000000, 1200000, 0, 0, 'BAD'])
  assert.deepEqual([value('yes/no', 'Haan'), value('yes/no', 'नहीं'), value('yes/no', true), value('yes/no', 'perhaps')], [true, false, true, 'BAD'])
  assert.deepEqual([value('link', 'https://tenders.example/7'), value('link', 'javascript:alert(1)'), value('link', 'tenders.example')], ['https://tenders.example/7', 'BAD', 'BAD'])
  assert.deepEqual([value('text', '0012'), value('text', '=SUM(A1)'), value('text', '  '), value('text', 'x'.repeat(2001))], ['0012', '=SUM(A1)', null, 'BAD'])
  assert.deepEqual([shown('money', 12345678), shown('yes/no', false), shown('text', '0012')], ['1,23,45,678', 'no', '0012'])
})

test('one key in other spellings is one key: case, spaces, kinds of dash, Hindi digits; another key is another', () => {
  for (const x of ['pwd/2027-15', 'PWD / 2027 – 15', 'PWD/2027—15', ' pwd/2027‑15 ', 'PWD/२०२७-१५', 'PWD/2027\u200b-15', 'ＰＷＤ/2027−15']) assert.equal(plainKey(x), 'pwd/2027-15', x)
  assert.equal(plainKey('निविदा – १२'), plainKey('निविदा-12'))
  assert.notEqual(plainKey('PWD/2027-15'), plainKey('PWD/2027-151'))
  assert.notEqual(plainKey('0012'), plainKey('12'))
  const two: Column[] = [{ name: 'A', kind: 'text', key: true }, { name: 'B', kind: 'text', key: true }]
  assert.notEqual(keyOf(two, ['1', '23']), keyOf(two, ['12', '3']))
})

const ask = (how: PutAsk['how'], columns: string[], rows: Cell[][], source: string | null = null): PutAsk => ({ how, columns, rows, source })
const plan = (a: PutAsk, there: Standing[] = []) => planOf(TENDERS, a, readRows(TENDERS, a), there)
const standing = (cells: Cell[], state: 'open' | 'closed' = 'open'): Standing => { const f = plan(ask('add', TENDERS.map((c) => c.name), [cells])).fresh[0]!; return { id: 'r1', no: 1, keyHash: f.keyHash, cells: f.cells, state, ver: 1 } }

test('add leaves what is there as it is and names the difference; both writes it; change never adds', () => {
  const there = [standing(['T-1', 'School', 250000, '31-03-2027', false, null])]
  const rows: Cell[][] = [['t – 1', 300000], ['T-2', 5]]
  const add = plan(ask('add', ['Tender no', 'Value'], rows), there)
  assert.deepEqual([add.fresh.length, add.updates.length, add.same, add.differs], [1, 0, 1, [{ key: 't – 1', column: 'Value', there: '2,50,000', given: '3,00,000' }]])
  const both = plan(ask('both', ['Tender no', 'Value'], rows), there)
  assert.deepEqual([both.fresh.length, both.updates.map((u) => [u.kind, u.cells[0], u.cells[1], u.cells[2]])], [1, [['changed', 'T-1', 'School', 300000]]])
  const change = plan(ask('change', ['Tender no', 'Value'], rows), there)
  assert.deepEqual([change.fresh.length, change.updates.length, change.notThere], [0, 1, ['T-2']])
})

test('null leaves a value, "(empty)" empties it, close and reopen change the state, a closed row is named', () => {
  const there = [standing(['T-1', 'School', 250000, null, null, null])]
  assert.equal(plan(ask('change', ['Tender no', 'Value'], [['T-1', null]]), there).same, 1)
  assert.equal(plan(ask('change', ['Tender no', 'Value'], [['T-1', '(empty)']]), there).updates[0]!.cells[2], null)
  assert.deepEqual(plan(ask('close', ['Tender no', 'Applied'], [['T-1', 'yes']]), there).updates.map((u) => [u.kind, u.state, u.cells[4], u.cells[1]]), [['closed', 'closed', true, 'School']])
  const closed = [{ ...there[0]!, state: 'closed' as const }]
  assert.deepEqual([plan(ask('close', ['Tender no'], [['T-1']]), closed).same, plan(ask('reopen', ['Tender no'], [['T-1']]), closed).updates[0]!.kind, plan(ask('add', ['Tender no'], [['T-1']]), closed).closedThere], [1, 'reopened', ['T-1']])
})

test('a row that does not fit is named and the others go in; the same key twice in one call goes in once', () => {
  const p = plan(ask('add', ['Tender no', 'Value', 'Last date'], [['T-1', 'ten', null], ['T-2', 1, '31-02-2027'], [null, 1, null], ['T-3', 1], ['T-4', 1, null], ['t – 4', 1, null], ['T-4', 2, null]]))
  assert.deepEqual([p.fresh.length, p.same, p.notTaken.map((x) => x.row)], [1, 1, [1, 2, 3, 4, 7]])
  assert.match(p.notTaken[0]!.why, /Value: "ten" is no amount/)
  assert.throws(() => plan(ask('add', ['Name'], [['x']])), /the key is missing.*Tender no/)
  assert.throws(() => plan(ask('add', ['Tender no'], Array.from({ length: 501 }, (_, i) => [String(i)]))), /at most 500 rows/)
  assert.throws(() => plan(ask('add', ['Tender no', 'tender NO'], [['a', 'b']])), /named twice/)
  assert.deepEqual(plan(ask('add', ['Tender no', 'Source'], [['a', 'https://x.example'], ['b', null]], 'the mail')).fresh.map((f) => f.source), ['https://x.example', 'the mail'])
})

const live = (no: number, cells: Cell[], state: 'open' | 'closed' = 'open'): LiveRow => ({ id: `r${no}`, no, cells, state, ver: 1, source: null, byUserId: 'asha', byCoworkerId: null, createdAt: new Date(0), changedByUserId: 'asha', changedByCoworkerId: null, changedSource: null, changedAt: new Date(0) })
const ROWS = [live(1, ['T-1', 'School A', 0.1, '2027-06-05', false, null]), live(2, ['T-2', 'School B', 0.2, '2027-06-30 15:00', true, null]), live(3, ['T-10', 'Hospital', null, '2027-07-01', false, null]), live(4, ['T-3', 'विद्यालय', 250000, null, null, null])]
const nos = (...where: Test[]) => matching(TENDERS, ROWS, where).map((r) => r.no)

test('finding compares days as days and money as money', () => {
  assert.deepEqual(nos({ column: 'last date', is: 'more', value: '31-05-2027' }, { column: 'Last date', is: 'less', value: '01-07-2027' }), [1, 2])
  assert.deepEqual(nos({ column: 'Last date', is: 'equals', value: '30-06-2027' }), [2])
  assert.deepEqual(nos({ column: 'Value', is: 'more', value: '2 lakh' }), [4])
  assert.deepEqual([nos({ column: 'Name', is: 'has', value: 'school' }), nos({ column: 'Name', is: 'has', value: 'विद्यालय' }), nos({ column: 'Applied', is: 'equals', value: 'no' }), nos({ column: 'Value', is: 'empty', value: null })], [[1, 2], [4], [1, 3], [3]])
  assert.throws(() => nos({ column: 'Name', is: 'more', value: 'a' }), /holds words/)
  assert.throws(() => nos({ column: 'Colour', is: 'empty', value: null }), /no-such-column/)
})

test('sorting puts empty cells last both ways, and T-10 after T-3', () => {
  assert.deepEqual(sorted(TENDERS, ROWS, { column: 'Value', down: false }).map((r) => r.no), [1, 2, 4, 3])
  assert.deepEqual(sorted(TENDERS, ROWS, { column: 'Value', down: true }).map((r) => r.no), [4, 2, 1, 3])
  assert.deepEqual(sorted(TENDERS, ROWS, { column: 'Tender no', down: false }).map((r) => r.no), [1, 2, 4, 3])
})

test('sums are exact and in lakh, days are counted by month, words are not added up', () => {
  const c = counted(TENDERS, ROWS, ['Value'], 'Last date')
  assert.deepEqual(c.sums, [{ column: 'Value', sum: 250000.3, shown: '2,50,000.30', counted: 3, empty: 1 }])
  assert.deepEqual(c.groups!.map((g) => [g.group, g.rows, g.sums[0]!.sum]), [['06-2027', 2, 0.3], ['(empty)', 1, 250000], ['07-2027', 1, 0]])
  assert.throws(() => counted(TENDERS, ROWS, ['Name'], null), /holds no figures/)
})

test('columns: a key is needed, no name twice, at most 60', () => {
  const c = (name: string, key = false): Column => ({ name, kind: 'text', key })
  assert.equal(columnTrouble(TENDERS), null)
  assert.match(columnTrouble([c('A')])!, /must be the key/)
  assert.match(columnTrouble([c('A', true), c('B', true), c('C', true)])!, /must be the key/)
  assert.match(columnTrouble([c('Last date', true), c('last-date')])!, /two columns/)
  assert.match(columnTrouble(Array.from({ length: 61 }, (_, i) => c(`c${i}`, i === 0)))!, /at most 60/)
})

test('in Excel a number with zeros in front stays, money is a figure, and nothing outside becomes a formula', () => {
  const s = sheetOf('Tenders: 2027/28 [all]', TENDERS, [0, 1, 2, 3, 4], [live(1, ['0012', '=1+1', 250000, '2027-06-05', false, null]), live(2, ['7', null, null, null, true, null], 'closed')])
  assert.deepEqual(s.rows, [['Tender no', 'Name', 'Value', 'Last date', 'Applied', 'Open or closed'], ['0012', '=1+1', { number: 250000, style: (s.rows[1]![2] as { style: string }).style }, '05-06-2027', 'no', 'open'], ['7', null, null, null, 'yes', 'closed']])
  assert.equal(s.name, 'Tenders 2027 28 all')
  assert.equal(sheetNameOf('???'), 'Register')
})

const line = (id: string, name: string, usedBy: string[] = []): RegisterLine => ({ id, organizationId: 'f', userId: 'u', scope: 'me', projectId: null, name, state: 'in-use', columns: TENDERS, label: 2, nextNo: 1, usedBy, changedAt: new Date(0), projectName: null, outside: false, open: 1, closed: 0, mayDelete: true })
test('a coworker is told of the register that fits by its name, and always of the one its repeating job uses', () => {
  const all = [line('a', 'Tender register'), line('b', 'Drawing register'), line('c', 'Visitors', ['s1'])]
  const ids = (goal: string, s: string | null = null) => fittingRegisters(goal, all, s).map((r) => r.id)
  assert.deepEqual(ids('Look for new school tenders and keep a list'), ['a'])
  assert.deepEqual(ids('Update the drawing register'), ['b'])
  assert.deepEqual(ids('Write a letter to the client'), [])
  assert.deepEqual(ids('Look for new tenders', 's1'), ['c', 'a'])
  assert.deepEqual(ids('Look for new tenders', 's2'), ['a'])
  assert.match(registerNote(fittingRegisters('x', all, 's1')), /never begin a new one/)
  assert.equal(registerNote([]), '')
  const hidden = registerNote([{ id: 'c', name: '', whose: '', columns: [], used: true, private: true }])
  assert.match(hidden, /private register[^]*registers__list/)
  assert.doesNotMatch(hidden, /<data>/)
})

test('a job that only watches may write into the person’s own list and nowhere else, and a try-out nowhere at all', () => {
  assert.deepEqual([heldBack('watch', 'D', 'registers.put'), heldBack('watch', 'D', 'registers.make'), heldBack('watch', 'D', 'registers.write'), heldBack('watch', 'C', 'registers.putshared'), heldBack('look', 'D', 'registers.put'), heldBack('trial', 'D', 'registers.put')], [null, null, 'only-watching', null, 'only-looking', 'only-a-trial'])
  assert.deepEqual(['make', 'put', 'putshared', 'share', 'write'].map((a) => heldBack('watch', a === 'make' || a === 'put' || a === 'write' ? 'D' : 'C', `registers.${a}`, true)), Array(5).fill('only-a-trial'))
  assert.deepEqual([heldBack('watch', 'R', 'registers.find', true), heldBack('watch', 'C', 'registers.share'), heldBack('look', 'C', 'registers.putshared')], [null, 'only-watching', 'only-looking'])
  assert.deepEqual([isTrying({ kind: 'run', trying: true }), isTrying({ kind: 'run' }), isTrying(null)], [true, false, false])
  const told = (trying: boolean) => standingNote({ mode: 'watch', parentJobId: null, standing: { kind: 'run', due: '2027-01-01T03:30:00Z', started: '2027-01-01T03:30:00Z', first: false, doneWhen: null, notes: '', notesNo: 0, lastGoodAt: null, hidden: [], ...(trying ? { trying } : {}) } })
  assert.match(told(true), /put nothing into a register/)
  assert.doesNotMatch(told(true), /You may add rows|belongs in a register/)
  assert.match(told(false), /You may add rows[^]*registers__putshared/)
})

test('on the card a changed row says its key, each old and new value, and what cannot be told apart at a glance', () => {
  const row = (cells: Cell[], state: 'open' | 'closed' = 'open'): Standing => ({ id: 'r1', no: 1, keyHash: 'k', cells, state, ver: 1 })
  assert.equal(changeLine(TENDERS, { row: row(['T-1', 'School', 250000, null, false, null]), cells: ['T-1', 'School', 300000, '2027-06-05', false, null], state: 'closed', kind: 'closed', source: null }), 'T-1: is closed; Value: "2,50,000" becomes "3,00,000"; Last date: "" becomes "05-06-2027"')
  const long = 'x'.repeat(200)
  assert.match(changeLine(TENDERS, { row: row(['T-1', long, null, null, null, null]), cells: ['T-1', `${long}y`, null, null, null, null], state: 'open', kind: 'changed', source: null }), /Name: changed after its first 160 letters/)
})
