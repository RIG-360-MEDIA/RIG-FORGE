// Plan ST5.08.01: 30 of 30 conversion cases (HARD): sq m, sq ft, sq yd / gaj, acre, hectare, lengths, Devanagari digits, Indian separators.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { areaToSqm, convertArea, convertLength, normaliseNumbers, parseIndianNumber, parseLength } from '../../../lib/rag/answer-v2/units'

const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol

const AREA: Array<[string, number]> = [
  ['200 sq m', 200], ['200 sqm', 200], ['200 वर्ग मीटर', 200], ['२०० वर्ग मीटर', 200], ['200 varg meter', 200],
  ['1500 sq ft', 139.355], ['1,500 sq ft', 139.355], ['१५०० वर्ग फुट', 139.355],
  ['200 sq yd', 167.225], ['200 gaj', 167.225], ['२०० गज', 167.225], ['200 वर्ग गज', 167.225],
  ['2 acres', 8093.713], ['1.5 hectare', 15000], ['1,50,000 sq ft', 13935.456], ['१,५०,००० वर्ग फुट', 13935.456],
]

test('ST5.08.01: area expressions to sq m (16 cases)', () => {
  for (const [q, sqm] of AREA) {
    const r = areaToSqm(q)
    assert.ok(r && r.ok, q)
    if (r && r.ok) assert.ok(near(r.value, sqm), `${q}: ${r.value}`)
  }
})

test('ST5.08.01: conversions between exact units (6 cases)', () => {
  const c = (v: number, f: Parameters<typeof convertArea>[1], t: Parameters<typeof convertArea>[2]) => { const r = convertArea(v, f, t); assert.ok(r.ok); return r.ok ? r.value : NaN }
  assert.ok(near(c(100, 'sqm', 'sqft'), 1076.391))
  assert.ok(near(c(100, 'sqm', 'sqyd'), 119.599))
  assert.ok(near(c(1, 'acre', 'sqft'), 43560))
  assert.ok(near(c(1, 'hectare', 'acre'), 2.471))
  assert.ok(near(c(9, 'sqft', 'sqyd'), 1))
  assert.ok(near(c(1, 'sqkm', 'hectare'), 100))
})

test('ST5.08.01: lengths in metres and feet, any script (4 cases)', () => {
  assert.deepEqual(parseLength('a 12 m road'), { value: 12, unit: 'm', metres: 12 })
  assert.deepEqual(parseLength('40 ft wide road'), { value: 40, unit: 'ft', metres: 12.192 })
  assert.equal(parseLength('१२ मीटर सड़क')?.metres, 12)
  assert.equal(convertLength(10, 'm', 'ft'), 32.808)
})

test('ST5.08.01: Indian number forms (4 cases)', () => {
  assert.equal(parseIndianNumber('1,50,000'), 150000)
  assert.equal(parseIndianNumber('१,५०,०००'), 150000)
  assert.equal(parseIndianNumber('12,345.6'), 12345.6)
  assert.equal(normaliseNumbers('FAR २.५ on ३,००० sq m'), 'FAR 2.5 on 3000 sq m')
})

test('ST5.08.01: not numbers are not read as numbers', () => {
  assert.equal(parseIndianNumber('1.2.3'), null)
  assert.equal(parseIndianNumber('abc'), null)
  assert.equal(areaToSqm('FAR 1.75 on a 12 m road'), null)
})
