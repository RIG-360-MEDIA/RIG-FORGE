// Plan ST5.08.01 (HARD): regional units convert only with a factor for that state that cites its source; otherwise a flag, never a number.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { areaToSqm, convertArea, REGION_FACTORS, type RegionFactor } from '../../../lib/rag/answer-v2/units'

// Test fixtures only: the factor values are placeholders, not facts about any state.
const FIXTURE_FACTORS: RegionFactor[] = [
  { unit: 'bigha', state: 'Uttar Pradesh', sqm: 1000, source: { document: 'fixture-up.pdf', page: 1 } },
  { unit: 'bigha', state: 'Uttarakhand', sqm: 800, source: { document: 'fixture-uk.pdf', page: 2 } },
]

test('units.region: no verified factor yet: every regional unit is a flag', () => {
  assert.equal(REGION_FACTORS.length, 0)
  for (const q of ['2 bigha', '5 marla', '1 kanal', '10 biswa', '2 बीघा']) {
    for (const state of [undefined, 'Uttar Pradesh', 'Uttarakhand']) {
      const r = areaToSqm(q, { state })
      assert.ok(r, q)
      assert.equal(r!.ok, false, `${q} ${state}`)
      if (r && !r.ok) assert.equal(r.flag, 'region factor unknown')
    }
  }
})

test('units.region: bigha in UP vs Uttarakhand gives different factors, each with its source', () => {
  const up = convertArea(2, 'bigha', 'sqm', { state: 'Uttar Pradesh', factors: FIXTURE_FACTORS })
  const uk = convertArea(2, 'bigha', 'sqm', { state: 'Uttarakhand', factors: FIXTURE_FACTORS })
  assert.ok(up.ok && uk.ok)
  if (up.ok && uk.ok) {
    assert.notEqual(up.value, uk.value)
    assert.equal(up.source?.document, 'fixture-up.pdf')
    assert.equal(uk.source?.document, 'fixture-uk.pdf')
  }
})

test('units.region: a factor without a source document is not used', () => {
  const unsourced = [{ unit: 'bigha', state: 'Uttar Pradesh', sqm: 1000, source: { document: '' } }] as RegionFactor[]
  assert.equal(convertArea(1, 'bigha', 'sqm', { state: 'Uttar Pradesh', factors: unsourced }).ok, false)
  assert.equal(convertArea(1, 'bigha', 'sqm', { state: 'Bihar', factors: FIXTURE_FACTORS }).ok, false)
})
