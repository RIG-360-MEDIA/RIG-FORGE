import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkAreaStatement, conversionSlip, csvLine, num, parseSheets } from '../../lib/area/check'

// Shapes copied from the firm's real area statements; numbers changed.
const TABLE = [
  '# Sheet: PROPOSED',
  'AREA STATEMENT FOR BLOCK 01,,,,',
  'SERIAL NO.,PARTICULARS,FLOOR AREA (SQM),FLOOR AREA (SQFT),KEYS',
  '1,GROUND FLOOR,100,1076.39,2',
  '2,FIRST FLOOR,200.5,2158.16,3',
  '3,SECOND FLOOR,50,538.2,1',
  '4,THIRD FLOOR,80,861.11,2',
  '5,FOURTH FLOOR,70,753.47,1',
  ' GRAND TOTAL ,,500.5,5387.33,9',
].join('\n')

const LABELS = [
  '# Sheet: Sheet1',
  'AREA CALCULATION FOR HOTEL,,,,,AREAS,',
  'TOTAL AREA AS PER REGISTRY PROVIDED,,,,,20000,SQM',
  'AREA TO BE SUBTRACTED FROM THAT,,,,,4000,SQM',
  'FINAL PLOT AREA,,,,,16000,SQM',
  'TOTAL FAR AREA OF MAIN BUILDING,,,,,12000,SQM',
  'TOTAL FAR AREA OF C BLOCK,,,,,8000,SQM',
  'PERMISSIBLE FAR ,,,,,2,',
  'ADDITIONAL FAR ARCHITECTURE,,,,,0.2,',
  'GREEN BUILDING FAR,,,,,0.1,',
  'TOTAL FAR PERMISSIBLE,,,,,2.3,',
  'FAR ACHIEVED,,,,,1.25,',
  'FAR AREA ACHIEVED,,,,,20000,SQM',
  'MAXIMUM FAR AREA POSSIBLE,,,,,36800,SQM',
  'FAR AREA REMAINING,,,,,16800,SQM',
  'PERMISSIBLE GROUND COVERAGE,,,,,0.5,',
  'TOTAL COVERAGE ON SITE,,,,,6400,SQM',
  'GROUND COVERAGE ACHIEVED,,,,,0.4,',
  'REMAINING GROUND COVERAGE,,,,,0.1,',
  'REMAINING GROUND COVERAGE AREA,,,,,1600,SQM',
].join('\n')

test('csv and numbers', () => {
  assert.deepEqual(csvLine('a,"b, c",,"d ""q"""'), ['a', 'b, c', '', 'd "q"'])
  assert.equal(num('1,186.62'), 1186.62)
  assert.equal(num(' 12 '), 12)
  assert.equal(num('12%'), null)
  assert.equal(num('GROUND'), null)
  assert.equal(num(''), null)
  assert.deepEqual(parseSheets('# Sheet: A\nx,1\n\n# Sheet: B\ny,2').map((s) => [s.name, s.rows.length]), [['A', 1], ['B', 1]])
})

test('a correct table passes every total and conversion', () => {
  const r = checkAreaStatement(TABLE)
  const kinds = r.sheets[0].checks.map((c) => c.kind)
  assert.equal(kinds.filter((k) => k === 'column_total').length, 3) // sqm, sqft, keys
  assert.equal(kinds.filter((k) => k === 'unit_conversion').length, 5)
  assert.equal(r.wrong, 0, JSON.stringify(r.sheets[0].checks.filter((c) => !c.ok)))
})

test('a wrong total and a wrong conversion are caught with the right value', () => {
  const bad = TABLE.replace(' GRAND TOTAL ,,500.5,', ' GRAND TOTAL ,,505.5,').replace('2,FIRST FLOOR,200.5,2158.16', '2,FIRST FLOOR,200.5,2518.16')
  const r = checkAreaStatement(bad)
  const checks = r.sheets[0].checks
  // The conversion is a high-precision check: wrong, with the right value.
  const conv = checks.find((c) => c.kind === 'unit_conversion' && c.status === 'wrong')!
  assert.equal(conv.computed, 2158.16)
  // A total that no run of rows explains is reported, but as unreconciled, not as an error.
  const total = checks.find((c) => c.kind === 'column_total' && /SQM/.test(c.label))!
  assert.equal(total.status, 'unreconciled')
  assert.equal(total.stated, 505.5)
  assert.equal(r.wrong, 1)
})

test('FAR and coverage arithmetic of a label-value statement', () => {
  const r = checkAreaStatement(LABELS)
  const byKind = Object.fromEntries(r.sheets[0].checks.map((c) => [c.kind, c]))
  for (const k of ['plot_area', 'far_area_total', 'far_achieved', 'far_permissible_total', 'far_area_max', 'far_area_remaining', 'coverage_achieved', 'coverage_remaining', 'coverage_area_remaining']) {
    assert.ok(byKind[k], `missing ${k}`)
    assert.ok(byKind[k].ok, `${k}: stated ${byKind[k].stated}, computed ${byKind[k].computed}`)
  }
})

test('a wrong FAR achieved is caught', () => {
  const r = checkAreaStatement(LABELS.replace('FAR ACHIEVED,,,,,1.25,', 'FAR ACHIEVED,,,,,1.52,'))
  const c = r.sheets[0].checks.find((x) => x.kind === 'far_achieved')!
  assert.equal(c.ok, false)
  assert.equal(c.computed, 1.25)
})

test('two schemes in one sheet are checked separately', () => {
  const two = LABELS + '\n' + LABELS.split('\n').slice(1).join('\n').replace('FINAL PLOT AREA,,,,,16000', 'FINAL PLOT AREA,,,,,16000')
  const r = checkAreaStatement(two)
  assert.equal(r.sheets[0].checks.filter((c) => c.kind === 'far_achieved').length, 2)
  assert.equal(r.wrong, 0)
})

test('no relation is claimed where the labels are absent', () => {
  const r = checkAreaStatement('# Sheet: S\nROOM,AREA\nLIVING,20\nKITCHEN,10')
  assert.equal(r.checked, 0)
})

test('a total of square metre rows stated in square feet reconciles', () => {
  const t = ['# Sheet: S', 'FLOOR,AREA SQM', 'GROUND,100', 'FIRST,150', 'Total in Sqft,2690.98'].join(String.fromCharCode(10))
  const r = checkAreaStatement(t)
  assert.equal(r.sheets[0].checks[0].status, 'ok')
})

test('a section total over the last rows only reconciles', () => {
  const t = ['# Sheet: S', 'ITEM,AREA (SQM)', 'A,10', 'B,20', 'SUB TOTAL,30', 'C,5', 'D,6', 'TOTAL BLOCK 2,11'].join(String.fromCharCode(10))
  const r = checkAreaStatement(t)
  assert.deepEqual(r.sheets[0].checks.map((c) => c.status), ['ok', 'ok'])
})

test('a conversion slip is near the right value; other quantities are not called wrong', () => {
  assert.equal(conversionSlip(1170, 1076.39), true)
  assert.equal(conversionSlip(1, 44205.83), false)
  assert.equal(conversionSlip(71982000, 27770.86), false)
  assert.equal(conversionSlip(273.4, 136.7), false)
})
