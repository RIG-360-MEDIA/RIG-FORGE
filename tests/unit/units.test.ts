// Gap B8: area units in English, Hindi and romanised Hindi; regional units never guessed.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseArea, parseAreas } from '../../lib/rules/units'

const near = (a: number | null | undefined, b: number) => a !== null && a !== undefined && Math.abs(a - b) < 0.01

test('B8: square metres in every common spelling', () => {
  for (const q of ['200 sq m', '200 sqm', '200 sq. m', '200 sq mt', '200 sqmt', '200 square meters', '200 m2', '200 m²',
    '200 varg meter', '200 varg metre', '200 वर्ग मीटर', '200 वर्गमीटर', '२०० वर्ग मीटर', '200 व.मी.']) {
    const a = parseArea(`FAR for a ${q} residential plot`)
    assert.equal(a?.unit, 'sqm', q)
    assert.ok(near(a?.sqm, 200), q)
  }
})

test('B8: square yards and gaj convert exactly', () => {
  for (const q of ['200 sq yd', '200 square yards', '200 gaj', '200 gaz', '200 वर्ग गज', '२०० गज', '200 varg gaj']) {
    const a = parseArea(q)
    assert.equal(a?.unit, 'sqyd', q)
    assert.ok(near(a?.sqm, 167.225), `${q}: ${a?.sqm}`)
  }
})

test('B8: square feet, acres, hectares', () => {
  assert.ok(near(parseArea('1,500 sq ft')?.sqm, 139.355))
  assert.ok(near(parseArea('1500 वर्ग फुट')?.sqm, 139.355))
  assert.ok(near(parseArea('2 acres')?.sqm, 8093.713))
  assert.ok(near(parseArea('1.5 hectare')?.sqm, 15000))
  assert.ok(near(parseArea('1.5 ha plot')?.sqm, 15000))
})

test('B8: spoken fractions and number words', () => {
  assert.equal(parseArea('dedh bigha zameen')?.value, 1.5)
  assert.equal(parseArea('dhai bigha')?.value, 2.5)
  assert.equal(parseArea('sadhe teen marla ka plot')?.value, 3.5)
  assert.equal(parseArea('paune do kanal')?.value, 1.75)
  assert.equal(parseArea('sava do bigha')?.value, 2.25)
  assert.equal(parseArea('डेढ़ बीघा')?.value, 1.5)
  assert.equal(parseArea('साढ़े तीन मरला')?.value, 3.5)
})

test('B8: regional units are never converted without a region', () => {
  for (const q of ['2 bigha', '5 marla', '1 kanal', '10 biswa', '3 guntha', '5 cent', '2 katha', '10 decimal', '2 बीघा']) {
    const a = parseArea(q)
    assert.ok(a, q)
    assert.equal(a!.sqm, null, q)
    assert.equal(a!.needsRegion, true, q)
  }
})

test('B8: numbers that are not areas are ignored', () => {
  assert.equal(parseArea('FAR 1.75 and 12 m road'), null)
  assert.equal(parseArea('MPD 2021'), null)
  assert.equal(parseArea('a 3 storey building'), null)
  assert.equal(parseArea('front setback 6 m'), null)
})

test('B8: several areas in one text', () => {
  const all = parseAreas('plots from 150 sq m to 250 वर्ग मीटर, or 300 gaj')
  assert.deepEqual(all.map((a) => a.unit), ['sqm', 'sqm', 'sqyd'])
})
