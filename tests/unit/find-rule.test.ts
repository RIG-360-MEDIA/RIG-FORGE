// Gap D1: the rule lookup picks the one approved row, or says why not.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { findRule, inBand, type Band, type RuleRow } from '../../lib/rules/find-rule'

const band = (lower: number | null, upper: number | null, lowerInclusive = true, upperInclusive = false): Band => ({ lower, upper, lowerInclusive, upperInclusive })
let n = 0
const row = (p: Partial<RuleRow>): RuleRow => ({
  id: `r${++n}`, documentId: 'd1', documentName: 'MDDA Bye-laws', parameter: 'far', useType: 'residential', terrain: null,
  plotArea: null, roadWidth: null, value: 1.75, valueText: null, unitSi: 'ratio', page: 12, originalText: 'row',
  effectiveFrom: null, effectiveTo: null, ...p,
})

const FAR = [
  row({ plotArea: band(35, 150), value: 2.0 }),
  row({ plotArea: band(150, 300), value: 1.75 }),
  row({ plotArea: band(300, null), value: 1.5 }),
]

test('D1: band edges: exactly 150 is in "150 to <300", not "35 to <150"', () => {
  const a = findRule(FAR, { parameter: 'far', useType: 'residential', plotAreaSqm: 150 })
  assert.equal(a.kind, 'rule')
  assert.equal(a.kind === 'rule' && a.row.value, 1.75)
  assert.equal(inBand(150, band(35, 150)), false)
})

test('D1: open top band and below the lowest band', () => {
  const top = findRule(FAR, { parameter: 'far', useType: 'Residential', plotAreaSqm: 5000 })
  assert.equal(top.kind === 'rule' && top.row.value, 1.5)
  const tiny = findRule(FAR, { parameter: 'far', useType: 'residential', plotAreaSqm: 20 })
  assert.equal(tiny.kind, 'no_rule')
  assert.equal(tiny.kind === 'no_rule' && tiny.nearest[0]!.value, 2.0)
})

test('D1: missing plot area asks, never answers', () => {
  const a = findRule(FAR, { parameter: 'far', useType: 'residential' })
  assert.equal(a.kind, 'needs_input')
  assert.deepEqual(a.kind === 'needs_input' && a.missing, ['plot_area'])
})

test('D1: no rule for another use or parameter is "no_rule", never 0', () => {
  const a = findRule(FAR, { parameter: 'far', useType: 'hospital', plotAreaSqm: 200 })
  assert.equal(a.kind, 'no_rule')
  assert.equal(findRule(FAR, { parameter: 'ground_coverage', useType: 'residential', plotAreaSqm: 200 }).kind, 'no_rule')
})

test('D1: plains and hills; superseded dates; road width', () => {
  const rows = [
    row({ parameter: 'setback_front', terrain: 'plains', plotArea: band(150, 250), value: 3.0, unitSi: 'm' }),
    row({ parameter: 'setback_front', terrain: 'hills', plotArea: band(150, 250), value: 2.0, unitSi: 'm' }),
  ]
  const ask = findRule(rows, { parameter: 'setback_front', useType: 'residential', plotAreaSqm: 200 })
  assert.deepEqual(ask.kind === 'needs_input' && ask.missing, ['terrain'])
  const hills = findRule(rows, { parameter: 'setback_front', useType: 'residential', plotAreaSqm: 200, terrain: 'hills' })
  assert.equal(hills.kind === 'rule' && hills.row.value, 2.0)

  const dated = [
    row({ plotArea: band(150, 300), value: 1.5, effectiveTo: '2019-12-31' }),
    row({ plotArea: band(150, 300), value: 1.75, effectiveFrom: '2020-01-01' }),
  ]
  assert.equal((findRule(dated, { parameter: 'far', useType: 'residential', plotAreaSqm: 200, date: '2026-12-08' }) as { row: RuleRow }).row.value, 1.75)
  assert.equal((findRule(dated, { parameter: 'far', useType: 'residential', plotAreaSqm: 200, date: '2018-06-01' }) as { row: RuleRow }).row.value, 1.5)

  const road = [
    row({ plotArea: band(150, 300), roadWidth: band(null, 12), value: 1.5 }),
    row({ plotArea: band(150, 300), roadWidth: band(12, null), value: 2.0 }),
  ]
  const needRoad = findRule(road, { parameter: 'far', useType: 'residential', plotAreaSqm: 200 })
  assert.deepEqual(needRoad.kind === 'needs_input' && needRoad.missing, ['road_width'])
  assert.equal((findRule(road, { parameter: 'far', useType: 'residential', plotAreaSqm: 200, roadWidthM: 12 }) as { row: RuleRow }).row.value, 2.0)
})

test('D1: two documents disagreeing is a conflict, agreeing is one answer', () => {
  const agree = [row({ plotArea: band(150, 300), value: 1.75 }), row({ documentId: 'd2', plotArea: band(100, 400), value: 1.75 })]
  assert.equal(findRule(agree, { parameter: 'far', useType: 'residential', plotAreaSqm: 200 }).kind, 'rule')
  const disagree = [row({ plotArea: band(150, 300), value: 1.75 }), row({ documentId: 'd2', plotArea: band(100, 400), value: 2.25 })]
  assert.equal(findRule(disagree, { parameter: 'far', useType: 'residential', plotAreaSqm: 200 }).kind, 'conflict')
})
