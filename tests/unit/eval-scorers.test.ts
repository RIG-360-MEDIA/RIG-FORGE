// Eval scorers (G1, G5): hand cases, including Indian digits, ratios and units.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { extractFigures, firstHitRank, isAbstention, meanReciprocalRank, recallAtK, scoreNumeric, wilson } from '../../lib/eval/scorers'

test('numeric: bare FAR, ratio form and Devanagari digits are correct', () => {
  assert.equal(scoreNumeric('The FAR is **1.75** [1].', { value: '1.75', unit: 'ratio' }).verdict, 'correct')
  assert.equal(scoreNumeric('FSI 1:1.75 applies [2].', { value: '1.75', unit: 'ratio' }).verdict, 'correct')
  assert.equal(scoreNumeric('एफ.ए.आर. १.७५ है [1]', { value: '1.75', unit: 'ratio' }).verdict, 'correct')
  assert.equal(scoreNumeric('Front setback 7.5 m, rear 3.0 m [1].', { value: '7.5', unit: 'm' }).verdict, 'correct')
  assert.equal(scoreNumeric('Ground coverage 65% [1].', { value: '65', unit: 'percent' }).verdict, 'correct')
  assert.equal(scoreNumeric('भू-आच्छादन 65 प्रतिशत', { value: '65', unit: 'percent' }).verdict, 'correct')
})

test('numeric: wrong figures are fatal; plot sizes do not count as a FAR', () => {
  assert.equal(scoreNumeric('For a 200 sq m plot the FAR is 2.0 [1].', { value: '1.75', unit: 'ratio' }).verdict, 'fatal_wrong_value')
  assert.equal(scoreNumeric('Ground coverage is 1.75% [1].', { value: '1.75', unit: 'ratio' }).verdict, 'fatal_wrong_unit')
  assert.equal(scoreNumeric('Front setback 6 m [1].', { value: '7.5', unit: 'm' }).verdict, 'fatal_wrong_value')
  assert.equal(scoreNumeric('I could not find this in the Uttarakhand bylaws.', { value: '1.75', unit: 'ratio' }).verdict, 'missing')
})

test('figures: units read after the number', () => {
  const f = extractFigures('Plots 150-250 sq m: front 3.0 m, FAR 1.70, coverage 65%')
  assert.deepEqual(f.map((x) => [x.value, x.unit]), [[150, 'unknown'], [250, 'sqm'], [3, 'm'], [1.7, 'unknown'], [65, 'percent']])
})

test('abstention detection in English and Hindi', () => {
  assert.equal(isAbstention('I could not find this in the bylaws and codes in the firm\'s library.'), true)
  assert.equal(isAbstention('मुझे यह उत्तराखंड के बायलॉज़ में नहीं मिला।'), true)
  assert.equal(isAbstention('The FAR is 1.75 [1].'), false)
})

test('retrieval metrics and Wilson interval', () => {
  assert.equal(firstHitRank(['a.pdf', 'MDDA Bye-laws.pdf'], 'mdda bye-laws.pdf'), 2)
  const ranks = [1, 3, null, 12]
  assert.equal(recallAtK(ranks, 10), 0.5)
  assert.ok(Math.abs(meanReciprocalRank(ranks) - (1 + 1 / 3 + 0 + 1 / 12) / 4) < 1e-9)
  const w = wilson(90, 100)
  assert.ok(w.low > 0.82 && w.low < 0.84 && w.high > 0.94 && w.high < 0.95, JSON.stringify(w))
  assert.deepEqual(wilson(0, 0), { p: 0, low: 0, high: 0 })
})

// 9 Dec 2026 baseline: gold values carry their unit or a word after the
// figure ("25 m2 area or fraction thereof", "10 seats", "2h", "6.0 Mts.").
// The target is the gold's first figure; "m2" is a unit, not the number 2.
test('scoreNumeric reads the gold figure out of a worded gold value', () => {
  assert.equal(scoreNumeric('1 car space per **25 m²** of floor area [1].', { value: '25 m2 area or fraction thereof', unit: 'sqm' }).verdict, 'correct')
  assert.equal(scoreNumeric('One car space for every 10 seats [2].', { value: '10 seats', unit: 'count' }).verdict, 'correct')
  assert.equal(scoreNumeric('The door needs a **2 hours** rating [4].', { value: '2h', unit: 'none' }).verdict, 'correct')
  assert.equal(scoreNumeric('Front setback 6.0 m [1].', { value: '6.0 Mts.', unit: 'm' }).verdict, 'correct')
  assert.equal(scoreNumeric('One space per 25 beds [1].', { value: '25 beds (Public)', unit: 'count' }).verdict, 'correct')
  assert.equal(scoreNumeric('Divide by 50 [1].', { value: '60', unit: 'none' }).verdict, 'fatal_wrong_value')
  assert.equal(scoreNumeric('Occupant load 3.6 m² per person [3].', { value: '6.00', unit: 'sqm' }).verdict, 'fatal_wrong_value')
})

test('scoreNumeric with a gold value that has no figure is missing, never wrong', () => {
  assert.equal(scoreNumeric('FAR 1.5 [1].', { value: 'Annexes J and K prevail', unit: 'none' }).verdict, 'missing')
})

// Red team 9 Dec (MAJOR 5).
test('citation markers are never read as figures', () => {
  assert.equal(scoreNumeric('The FAR is 1.75 [2].', { value: '2', unit: 'ratio' }).verdict, 'fatal_wrong_value')
  assert.equal(scoreNumeric('The FAR is 1.75 [1, 2][3].', { value: '3', unit: 'ratio' }).verdict, 'fatal_wrong_value')
  assert.equal(scoreNumeric('The FAR is 2 [1].', { value: '2', unit: 'ratio' }).verdict, 'correct')
})

test('an explicit gold number is the target, not the first figure of the worded value', () => {
  assert.equal(scoreNumeric('Front setback 6 m [1].', { value: 'Clause 4.2: 6 m', unit: 'm', numbers: [6] }).verdict, 'correct')
  assert.equal(scoreNumeric('Front setback 4.2 m [1].', { value: 'Clause 4.2: 6 m', unit: 'm', numbers: [6] }).verdict, 'fatal_wrong_value')
})

test('several gold figures: all stated is correct, some is partial', () => {
  const gold = { value: '4.5 / 3 / 1.5 / 1.5', unit: 'm' as const, numbers: [4.5, 3, 1.5] }
  assert.equal(scoreNumeric('Front 4.5 m, rear 3 m, sides 1.5 m [1].', gold).verdict, 'correct')
  assert.equal(scoreNumeric('Front 4.5 m, rear 6 m [1].', gold).verdict, 'partial')
})

test('a gold figure may list alternatives (printed 225, meant 2.25)', () => {
  const gold = { value: '225 vs 275', unit: 'ratio' as const, numbers: [[2.25, 225], [2.75, 275]] }
  assert.equal(scoreNumeric('2013: FAR 2.25; 2018: FAR 2.75 [1][2].', gold).verdict, 'correct')
  assert.equal(scoreNumeric('2013: 225; 2018: 275 [1][2].', gold).verdict, 'correct')
})

test('several gold figures of different units: each is matched by value (one unit cannot fit them all)', () => {
  assert.equal(scoreNumeric('FAR is 2.0 and coverage 60% [1].', { value: 'FAR 2.0, coverage 60%', unit: 'ratio', numbers: [2, 60] }).verdict, 'correct')
  // A single gold figure keeps its unit check.
  assert.equal(scoreNumeric('Front setback 6% [1].', { value: '6 m', unit: 'm', numbers: [6] }).verdict, 'fatal_wrong_unit')
})
