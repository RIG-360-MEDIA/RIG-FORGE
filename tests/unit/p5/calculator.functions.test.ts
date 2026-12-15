// Plan ST5.08.02: each calculator function; rounding to input precision; 0.5% tolerance (627 vs 627.1).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { areaConvert, builtUpFromFar, coverageArea, ecsFromArea, ecsFromUnits, heightFromFloors, percentAddOn, roundToInputs, valueForBand, withinTolerance } from '../../../lib/rag/answer-v2/calculator'

test('calculator: coverage area = plot x coverage%', () => {
  const r = coverageArea({ plotAreaSqm: 200, coveragePct: 60 }, [1])
  assert.deepEqual([r.value, r.unit, r.citations], [120, 'sq m', [1]])
  assert.match(r.steps[0]!, /200 sq m × 60% = 120 sq m/)
  assert.throws(() => coverageArea({ plotAreaSqm: 200, coveragePct: 160 }))
})

test('calculator: built-up from FAR', () => {
  assert.equal(builtUpFromFar({ plotAreaSqm: 2000, far: 1.25 }).value, 2500)
  assert.equal(builtUpFromFar({ plotAreaSqm: 167.225, far: 1.75 }).value, 292.644)
})

test('calculator: ECS from area rounds up to whole spaces', () => {
  assert.equal(ecsFromArea({ areaSqm: 2000, sqmPerEcs: 100 }).value, 20)
  assert.equal(ecsFromArea({ areaSqm: 2050, sqmPerEcs: 100 }).value, 21)
  assert.throws(() => ecsFromArea({ areaSqm: 100, sqmPerEcs: 0 }))
})

test('calculator: ECS from units, the 40/4 + 40/8 case', () => {
  const r = ecsFromUnits({ units: 40, unitsPerEcs: 4, visitorUnitsPerEcs: 8 })
  assert.equal(r.value, 15)
  assert.deepEqual(r.steps, ['40 units ÷ 4 = 10 ECS', 'visitors: 40 units ÷ 8 = 5 ECS', 'total: 10 + 5 = 15 ECS'])
})

test('calculator: height from floors, percentage add-on, unit conversion', () => {
  assert.equal(heightFromFloors({ floors: 4, floorHeightM: 3.3, plinthM: 0.45 }).value, 13.65)
  assert.equal(percentAddOn({ base: 1.5, pct: 20 }).value, 1.8)
  assert.equal(areaConvert({ value: 200, from: 'sqyd', to: 'sqm' }).value, 167.225)
  assert.throws(() => areaConvert({ value: 2, from: 'bigha', to: 'sqm' }), /region factor unknown/)
})

test('calculator: setbacks by band, lower bound included, upper excluded ([150, 250))', () => {
  const bands = [{ lower: null, upper: 150, value: 3 }, { lower: 150, upper: 250, value: 4.5 }, { lower: 250, upper: null, value: 6 }]
  assert.equal(valueForBand(149.99, bands)?.value, 3)
  assert.equal(valueForBand(150, bands)?.value, 4.5)
  assert.equal(valueForBand(250, bands)?.value, 6)
  assert.equal(valueForBand(-1, [{ lower: 0, upper: 10, value: 1 }]), null)
})

test('calculator: rounding to the precision of the inputs; 627 vs 627.1 within 0.5%', () => {
  assert.equal(roundToInputs(627.15, [418.1, 1.5]), 627.2)
  assert.equal(roundToInputs(626.6666, [940, 2]), 627)
  assert.ok(withinTolerance(627.1, 627))
  assert.ok(withinTolerance(627, 627.1))
  assert.ok(!withinTolerance(640, 627))
  assert.ok(!withinTolerance(627.1, 627, 0), 'printed values are exact')
})

test('calculator: bad inputs throw, never a number', () => {
  assert.throws(() => builtUpFromFar({ plotAreaSqm: -1, far: 1 }))
  assert.throws(() => builtUpFromFar({ plotAreaSqm: Number.NaN, far: 1 }))
})
