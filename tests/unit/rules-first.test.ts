// Gap D1 / RC8: a numeric question is answered from a verified rule only when
// it is one plain lookup and exactly one row set fits; otherwise 'none'.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyzeQuery } from '../../lib/rag/query-match'
import { answerFromRows } from '../../lib/rules/answer-rule'
import type { Band, RuleParameter, RuleRow } from '../../lib/rules/find-rule'
import { ruleLookupPlan } from '../../lib/rules/question'

const plan = (q: string) => ruleLookupPlan(q, analyzeQuery(q))
const band = (lower: number | null, upper: number | null, lowerInclusive = true, upperInclusive = true): Band => ({ lower, upper, lowerInclusive, upperInclusive })
let n = 0
const row = (p: Partial<RuleRow>): RuleRow => ({
  id: `r${++n}`, documentId: 'up', documentName: 'uttarpradesh bylaws.pdf', parameter: 'far', useType: 'residential', terrain: null,
  plotArea: null, roadWidth: null, value: 1.75, valueText: null, unitSi: 'ratio', page: 40, originalText: 'row as printed',
  effectiveFrom: null, effectiveTo: null, subUse: null, tableLabel: 'Table 3', printed: null, ...p,
})
const by = (rows: RuleRow[]) => {
  const m = new Map<RuleParameter, RuleRow[]>()
  for (const r of rows) m.set(r.parameter, [...(m.get(r.parameter) ?? []), r])
  return m
}

test('D1: plain lookups get a plan; comparisons, history and arithmetic do not', () => {
  const p = plan('What is the FAR for a 200 sq m residential plot in Lucknow?')
  assert.deepEqual(p?.parameters, ['far'])
  assert.equal(p?.useType, 'residential')
  assert.equal(p?.plotAreaSqm, 200)
  assert.equal(plan('FAR for residential plots: 2008 bylaws versus 2025?'), null)
  assert.equal(plan('How many ECS for a 3000 sq m group housing plot?'), null)
  assert.equal(plan('Can I exceed the FAR on a residential plot by purchasing?'), null)
  assert.equal(plan('What is FAR?'), null) // no use
  assert.equal(plan('FAR and setback for a commercial and residential plot'), null) // two uses
})

test('D1: setbacks: one side, or all four', () => {
  assert.deepEqual(plan('Front setback for a 300 sq m residential plot')?.parameters, ['setback_front'])
  assert.deepEqual(plan('Setbacks for a 300 sq m residential plot')?.parameters, ['setback_front', 'setback_rear', 'setback_side1', 'setback_side2'])
  assert.deepEqual(plan('Maximum FAR and ground coverage for a residential plot of 250 sq m')?.parameters, ['far_max', 'ground_coverage'])
})

test('D1: the row whose band holds the plot answers, cited to its page', () => {
  const rows = [row({ plotArea: band(null, 150), value: 2.0 }), row({ plotArea: band(150, 300, false, true), value: 1.75, printed: '1.75' })]
  const a = answerFromRows(by(rows), plan('FAR for a 200 sq m residential plot')!)
  assert.equal(a.kind, 'answer')
  assert.ok(a.kind === 'answer' && a.text.includes('**1.75**') && a.text.includes('page 40') && a.text.includes('above 150 to 300 sq m plot'))
})

test('D1: a missing plot size, or rows that disagree, give no rule answer', () => {
  const rows = [row({ plotArea: band(null, 150), value: 2.0 }), row({ plotArea: band(150, 300, false, true), value: 1.75 })]
  assert.equal(answerFromRows(by(rows), plan('FAR for a residential plot')!).kind, 'none')
  const two = [row({ value: 1.8, subUse: 'Plotted' }), row({ value: 2.0, subUse: 'Studio apartments' })]
  assert.equal(answerFromRows(by(two), plan('FAR for residential buildings')!).kind, 'none')
})

test('D1: a sub-use the question names settles a disagreement', () => {
  const rows = [
    row({ useType: 'healthcare', value: 1.8, subUse: 'Dispensary/health care centre' }),
    row({ useType: 'healthcare', value: 2.5, subUse: 'Hospital in any system of medicine' }),
  ]
  const a = answerFromRows(by(rows), plan('Maximum FAR for a hospital')!)
  assert.ok(a.kind === 'answer' && a.rows[0]!.value === 2.5)
})

test('D1: a hill-area question is answered only by rows marked for hills', () => {
  const general = [row({ value: 1.8 })]
  assert.equal(answerFromRows(by(general), plan('FAR for a residential plot in a hill area')!).kind, 'none')
  const hills = [...general, row({ value: 1.5, terrain: 'hills' })]
  const a = answerFromRows(by(hills), plan('FAR for a residential plot in a hill area')!)
  assert.ok(a.kind === 'answer' && a.rows[0]!.value === 1.5)
})

test('D1: all four setbacks must resolve from one document', () => {
  const sb = (parameter: RuleParameter, value: number, documentId = 'up') => row({ parameter, value, unitSi: 'm', documentId, plotArea: band(150, 300, false, true) })
  const rows = [sb('setback_front', 3), sb('setback_rear', 3), sb('setback_side1', 1.5), sb('setback_side2', 1.5)]
  const a = answerFromRows(by(rows), plan('Setbacks for a 200 sq m residential plot')!)
  assert.ok(a.kind === 'answer' && a.rows.length === 4 && a.text.includes('Front setback: **3 m**'))
  assert.equal(answerFromRows(by(rows.slice(0, 3)), plan('Setbacks for a 200 sq m residential plot')!).kind, 'none')
  const mixed = [...rows.slice(0, 3), sb('setback_side2', 1.5, 'other')]
  assert.equal(answerFromRows(by(mixed), plan('Setbacks for a 200 sq m residential plot')!).kind, 'none')
})

test('D1: base and maximum FAR are separate lookups', () => {
  assert.deepEqual(plan('Base FAR for group housing on a 30 m road in a non-built-up area')?.parameters, ['far'])
  assert.deepEqual(plan('Base FAR and max FAR for group housing on a 30 m road in a non-built-up area')?.parameters, ['far', 'far_max'])
  // a document with base and maximum FAR: "maximum" never reads the base column
  const rows = [row({ parameter: 'far', value: 1.5, columnLabel: 'Base FAR' })]
  assert.equal(answerFromRows(by(rows), plan('Maximum FAR for a residential plot')!).kind, 'none')
})

test('D1: built-up and non-built-up rows answer only a question naming that area', () => {
  const p = plan('Group housing in a non-built-up area on a 30 m road: base FAR?')!
  assert.equal(p.areaType, 'non_built_up')
  assert.equal(plan('Hotel in a built-up area on a 20 m road under LDA: base FAR?')?.areaType, 'built_up')
  assert.equal(plan('How much built-up area can I build on a 300 sq m residential plot?'), null) // a quantity, not a place
  const rows = [
    row({ useType: 'group_housing', roadWidth: band(24, 45, false, true), value: 1.5, areaType: 'built_up' }),
    row({ useType: 'group_housing', roadWidth: band(24, 45, false, true), value: 2.5, areaType: 'non_built_up' }),
  ]
  const a = answerFromRows(by(rows), p)
  assert.ok(a.kind === 'answer' && a.rows[0]!.value === 2.5 && a.text.includes('non-built-up areas'))
  // no area named: rows that split by area do not answer
  assert.equal(answerFromRows(by(rows), plan('Group housing on a 30 m road: base FAR?')!).kind, 'none')
  assert.equal(answerFromRows(by(rows.slice(0, 1)), plan('Group housing on a 30 m road: base FAR?')!).kind, 'none')
})
