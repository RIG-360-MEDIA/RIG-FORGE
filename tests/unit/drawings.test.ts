import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildMatrix, compareRevisions, compareSheetNumbers, disciplineFromNumber, latestRevision, nextTransmittalNumber,
  normalizeRevision, recipientKey, validateRevision, validateSheet, validateTransmittal, wasSupersededWhenSent,
  type ItemIn, type RevisionRow, type SheetIn, type TransmittalIn,
} from '../../lib/drawings/rules'
import { folderDate, groupForImport, looksLikeDrawing, normalizeFolder, parseDrawingFileName } from '../../lib/drawings/filename'

const d = (s: string) => new Date(`${s}T00:00:00.000Z`)

test('sheet numbers sort naturally', () => {
  const s = ['A-110', 'S-001', 'A-102', 'A-101', 'A101A', 'A-9']
  assert.deepEqual([...s].sort(compareSheetNumbers), ['A-9', 'A-101', 'A101A', 'A-102', 'A-110', 'S-001'])
  assert.ok(compareSheetNumbers('2', '10') < 0)
})

test('discipline from the number letters', () => {
  assert.equal(disciplineFromNumber('A-101'), 'Architecture')
  assert.equal(disciplineFromNumber('ST000'), 'Structure')
  assert.equal(disciplineFromNumber('SH-4'), null)
  assert.equal(disciplineFromNumber('12'), null)
})

test('revision codes normalise and order within a series only', () => {
  assert.equal(normalizeRevision('rev 3'), 'R3')
  assert.equal(normalizeRevision('Rev-B'), 'B')
  assert.equal(normalizeRevision('P01'), 'P01')
  assert.equal(normalizeRevision('revised'), null)
  assert.ok(compareRevisions('R1', 'R2')! < 0)
  assert.ok(compareRevisions('R10', 'R2')! > 0)
  assert.ok(compareRevisions('P02', 'P1')! > 0)
  assert.equal(compareRevisions('P3', 'C1'), null)
  assert.ok(compareRevisions('B', 'A')! > 0)
})

const revs: RevisionRow[] = [
  { sheetId: 's1', code: 'R1', date: d('2026-01-10') },
  { sheetId: 's1', code: 'R2', date: d('2026-02-10') },
  { sheetId: 's1', code: 'R10', date: d('2026-03-10') },
]

test('latest revision at a date, and superseded issue detection', () => {
  assert.equal(latestRevision(revs), 'R10')
  assert.equal(latestRevision(revs, d('2026-02-15')), 'R2')
  assert.equal(latestRevision(revs, d('2025-12-31')), null)
  assert.equal(wasSupersededWhenSent('R1', revs, d('2026-02-15')), true)
  assert.equal(wasSupersededWhenSent('R2', revs, d('2026-02-15')), false)
  assert.equal(wasSupersededWhenSent('R1', revs, d('2026-01-20')), false)
  // across series, by the date each revision was made
  const pc: RevisionRow[] = [{ sheetId: 's', code: 'P2', date: d('2026-01-01') }, { sheetId: 's', code: 'C1', date: d('2026-02-01') }]
  assert.equal(latestRevision(pc), 'C1')
  assert.equal(wasSupersededWhenSent('P2', pc, d('2026-03-01')), true)
  assert.equal(wasSupersededWhenSent('C1', pc, d('2026-03-01')), false)
})

test('transmittal numbers continue per project', () => {
  assert.equal(nextTransmittalNumber([]), 'T-001')
  assert.equal(nextTransmittalNumber(['T-001', 'T-009', 'x']), 'T-010')
  assert.equal(nextTransmittalNumber(['T-999']), 'T-1000')
})

test('recipient key: company wins, case and spaces ignored', () => {
  assert.equal(recipientKey('Mr Rao', 'MDDA '), 'mdda')
  assert.equal(recipientKey('  Site  Engineer', null), 'site engineer')
})

test('the issue matrix: cells, superseded marks, never issued, who holds the latest', () => {
  const sheets: SheetIn[] = [
    { id: 's2', number: 'A-110', title: 'Section', currentRevision: 'R1', status: 'wip' },
    { id: 's1', number: 'A-101', title: 'Ground floor plan', currentRevision: 'R10', status: 'for_construction' },
    { id: 's3', number: 'A-102', title: 'First floor plan', currentRevision: null, status: 'wip' },
    { id: 's4', number: 'A-120', title: 'Old', currentRevision: null, status: 'void' },
  ]
  const all: RevisionRow[] = [...revs, { sheetId: 's2', code: 'R1', date: d('2026-01-05') }]
  const tr: TransmittalIn[] = [
    { id: 't2', number: 'T-002', date: d('2026-02-20'), toName: 'Site', toCompany: 'Contractor', purpose: 'for_construction', acknowledgedOn: null },
    { id: 't1', number: 'T-001', date: d('2026-01-15'), toName: 'Mr Rao', toCompany: 'Client', purpose: 'for_approval', acknowledgedOn: d('2026-01-16') },
    { id: 't3', number: 'T-003', date: d('2026-03-12'), toName: 'Mr Rao', toCompany: 'client', purpose: 'for_information', acknowledgedOn: null },
  ]
  const items: ItemIn[] = [
    { transmittalId: 't1', sheetId: 's1', revision: 'R1' },
    { transmittalId: 't1', sheetId: 's2', revision: 'R1' },
    { transmittalId: 't2', sheetId: 's1', revision: 'R1' }, // R2 existed by then: superseded
    { transmittalId: 't3', sheetId: 's1', revision: 'R10' },
  ]
  const m = buildMatrix(sheets, all, tr, items)
  assert.deepEqual(m.columns.map((c) => c.number), ['T-001', 'T-002', 'T-003'])
  assert.deepEqual(m.rows.map((r) => r.sheet.number), ['A-101', 'A-102', 'A-110', 'A-120'])
  const a101 = m.rows[0]
  assert.equal(a101.latest, 'R10')
  assert.deepEqual(a101.cells.t2, { revision: 'R1', superseded: true, latestThen: 'R2' })
  assert.equal(a101.cells.t1.superseded, false)
  assert.equal(m.supersededSent, 1)
  assert.deepEqual(m.recipients.map((r) => r.key), ['client', 'contractor'])
  const hold = Object.fromEntries(a101.holdings.map((h) => [h.recipient, h]))
  assert.equal(hold.client.revision, 'R10')
  assert.equal(hold.client.current, true)
  assert.equal(hold.contractor.revision, 'R1')
  assert.equal(hold.contractor.current, false)
  assert.equal(m.staleHoldings, 1)
  assert.equal(m.rows[1].neverIssued, true)
  assert.equal(m.neverIssued, 1, 'a void sheet is not counted as never issued')
})

test('validation refuses bad input and normalises good input', () => {
  assert.ok('error' in validateSheet({ number: '', title: 'x' }))
  assert.ok('error' in validateSheet({ number: 'A-1', title: 'x', status: 'done' }))
  assert.ok('error' in validateSheet({ number: 'A-1', title: 'x', nasPath: '/a/../b' }))
  assert.deepEqual(validateSheet({ number: ' a-101 ', title: 'Plan' }), { value: { number: 'A-101', title: 'Plan', discipline: 'Architecture', status: 'wip', nasPath: null } })
  assert.ok('error' in validateRevision({ code: 'revised', date: '2026-01-01' }))
  assert.ok('error' in validateRevision({ code: 'R1', date: '2026-02-30' }))
  assert.equal((validateRevision({ code: 'rev 2', date: '2026-02-03' }) as { value: { code: string } }).value.code, 'R2')
  const ok = { date: '2026-02-01', toName: 'Mr Rao', purpose: 'for_approval', items: [{ sheetId: 's1', revision: 'r1' }] }
  assert.ok('value' in validateTransmittal(ok))
  assert.ok('error' in validateTransmittal({ ...ok, items: [] }))
  assert.ok('error' in validateTransmittal({ ...ok, purpose: 'for_fun' }))
  assert.ok('error' in validateTransmittal({ ...ok, items: [{ sheetId: 's1', revision: 'R1' }, { sheetId: 's1', revision: 'R2' }] }))
})

// File-name shapes seen in the firm's index (names changed).
test('file names: the shapes found on the NAS', () => {
  const p = (n: string) => { const r = parseDrawingFileName(n); return r.ok ? r.value : r.reason }
  assert.deepEqual(p('A-101_R2_Ground Floor Plan.pdf'), { number: 'A-101', revision: 'R2', title: 'Ground Floor Plan', date: null, discipline: 'Architecture' })
  assert.deepEqual(p('Project Template - Sheet - A102 - FIRST FLOOR PLAN.pdf'), { number: 'A102', revision: null, title: 'FIRST FLOOR PLAN', date: null, discipline: 'Architecture' })
  assert.equal((p('ST000 - Column Center Line.pdf') as { number: string }).number, 'ST000')
  const sh = p('CLIENT_TOWER_FIRST_FLOOR_FRAMING_PLAN__30-09-2021_-SH-1.pdf') as { number: string; title: string; date: string }
  assert.deepEqual([sh.number, sh.title, sh.date], ['SH-1', 'CLIENT TOWER FIRST FLOOR FRAMING PLAN', '2021-09-30'])
  assert.deepEqual(p('452 R0 B1-BEAM SHEET-2.pdf'), { number: 'SH-2', revision: 'R0', title: '452 B1-BEAM', date: null, discipline: null })
  assert.equal((p('5-SECTION.pdf') as { number: string }).number, '5')
  assert.equal((p('2025.01.24_HTL_FIRST FLOOR SLAB SH2.pdf') as { date: string }).date, '2025-01-24')
  assert.equal(p('GROUND FLOOR PLAN.pdf'), 'no_sheet_number')
  assert.equal(p('A-03.pdf'), 'no_title')
  assert.equal(p('notes.docx'), 'not_drawing_file')
  assert.equal(looksLikeDrawing('Hybrid Quotation-20 KVA.pdf'), false)
  assert.equal(looksLikeDrawing('door design.pdf'), true)
  assert.equal(looksLikeDrawing('A001 - Something.pdf'), true)
  assert.equal(looksLikeDrawing('200923161859.pdf'), false)
})

test('import grouping: one sheet per number, newest file wins, reused sequence numbers refused', () => {
  assert.equal(folderDate('18-08-18'), '2018-08-18')
  assert.equal(folderDate('07-09--18'), '2018-09-07')
  assert.equal(folderDate('27092018'), '2018-09-27')
  assert.equal(folderDate('with corridor'), null)
  const g = groupForImport([
    '/P/18-08-18/T - Sheet - A101 - GROUND FLOOR PLAN.pdf',
    '/P/30-08-18/T - Sheet - A101 - GROUND FLOOR PLAN REV.pdf',
    '/P/x/A-102_R1_First floor.pdf',
    '/P/x/A-102_R3_First floor plan.pdf',
    '/P/mail/1-ground floor.pdf',
    '/P/mail/1-lower ground floor.pdf',
    '/P/mail/3-footing detail.pdf',
    '/P/mail/SITE PLAN.pdf',
  ])
  const by = Object.fromEntries(g.sheets.map((s) => [s.number, s]))
  assert.deepEqual(Object.keys(by), ['3', 'A101', 'A-102'])
  assert.equal(by.A101.revisionDate, '2018-08-30')
  assert.equal(by.A101.revision, 'R0')
  assert.equal(by.A101.files, 2)
  assert.equal(by['A-102'].revision, 'R3')
  assert.equal(by['A-102'].title, 'First floor plan')
  assert.deepEqual(g.failed.map((f) => f.reason).sort(), ['no_sheet_number', 'sequence_number_reused', 'sequence_number_reused'])
})

test('import folder is normalised and cannot climb', () => {
  assert.equal(normalizeFolder(' /A/B/ '), '/A/B')
  assert.equal(normalizeFolder('A\\B'), '/A/B')
  assert.equal(normalizeFolder('/A/../B'), null)
  assert.equal(normalizeFolder('/'), null)
  assert.equal(normalizeFolder(7), null)
})
