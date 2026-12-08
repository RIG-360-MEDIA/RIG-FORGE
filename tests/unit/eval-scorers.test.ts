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
