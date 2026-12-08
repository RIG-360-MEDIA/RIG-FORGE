// I-4 / D6 layer 1: every figure shown is in a cited passage, the question, a
// findRule result or checked arithmetic on those; anything else is replaced.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FIGURE_NOT_FOUND, sentencesOf, unverifiedFigures, verifyAnswerNumbers } from '../../lib/rag/verify-numbers'

const P1 = { text: 'Commercial / office buildings\nPlot area (sq m)\nFront\nRear\nSide-1\nup to 600\n7.5\n3.0\n3.0\n600-1000\n8.0\n3.0\n3.0' }
const P2 = { text: 'आवासीय >150- 250 तक ६५ १.७० भू-आच्छादन', values: 'Plains ground coverage 65%, Plains FAR 1.70' }
const P3 = { text: 'FAR shall be 1:1.5 for plots above 2000 sq m; parking 1 ECS per 100 sq m.' }

test('figures printed in the cited passage stay, in any form (7.50 = 7.5, Devanagari, ratio)', () => {
  const answer = [
    '**The answer**',
    'For a 500 sq m commercial plot the front setback is 7.50 m and the rear 3 m [1].',
    '- Plains ground coverage: 65% and FAR 1.7 [2].',
    '- FAR: 1:1.5 above 2,000 sq m [3].',
  ].join('\n')
  const r = verifyAnswerNumbers({ answer, passages: [P1, P2, P3], question: 'setback for 500 sq m commercial plot' })
  assert.deepEqual(r.removed, [])
  assert.equal(r.text, answer)
  assert.ok(r.verified >= 6)
})

test('a figure in no cited passage is removed with its sentence, and said so', () => {
  const answer = 'The front setback is 7.5 m [1]. The rear setback is 4.5 m [1].\n- Side-1: 3.0 m [1].'
  const r = verifyAnswerNumbers({ answer, passages: [P1], question: 'setback for 500 sq m commercial plot' })
  assert.deepEqual(r.removed.map((x) => x.figure), ['4.5'])
  assert.ok(!r.text.includes('4.5'))
  assert.ok(r.text.includes('The front setback is 7.5 m [1].'))
  assert.ok(r.text.includes(`${FIGURE_NOT_FOUND.charAt(0).toUpperCase()}${FIGURE_NOT_FOUND.slice(1)}.`))
  assert.ok(r.text.includes('- Side-1: 3.0 m [1].'))
})

test('the figure must be in the passage the sentence cites, not just any passage', () => {
  // 1.70 is in passage 2, but the sentence cites passage 1.
  const r = verifyAnswerNumbers({ answer: '- FAR: 1.70 [1].', passages: [P1, P2], question: 'FAR for 200 sq m residential' })
  assert.equal(r.text, `- FAR: ${FIGURE_NOT_FOUND}.`)
})

test('an answer that cites nothing keeps no figure', () => {
  const r = verifyAnswerNumbers({ answer: 'The FAR is 2.25.', passages: [P1], question: 'FAR for 200 sq m residential' })
  assert.equal(r.removed.length, 1)
})

test('question numbers, plot-unit conversions and checked arithmetic are allowed; wrong arithmetic is not', () => {
  const q = 'FAR for a school on a 2,500 sq m plot'
  const passages = [{ text: 'Plot area >2000 Base FAR 1.5 Max FAR 2.25; playground at least 20% of the plot area' }]
  const ok = [
    'For a school on a 2,500 sq m plot (2,990 sq yd), Base FAR 1.5 and Max FAR 2.25 [1].',
    '- Base FAR: 2,500 sq m × 1.5 = 3,750 sq m [1].',
    '- Max FAR: 2,500 sq m × 2.25 = 5,625 sq m [1].',
    '- Playground: at least 20% of the plot area, so at least 500 sq m here [1].',
  ].join('\n')
  assert.deepEqual(verifyAnswerNumbers({ answer: ok, passages, question: q }).removed, [])
  const wrong = verifyAnswerNumbers({ answer: '- Max FAR: 2,500 sq m × 2.25 = 6,000 sq m [1].', passages, question: q })
  assert.deepEqual(wrong.removed.map((x) => x.figure), ['6,000'])
})

test('findRule values count as sources', () => {
  const r = verifyAnswerNumbers({ answer: 'Ground coverage 55% [1].', passages: [P1], question: 'coverage for 400 sq m commercial', ruleValues: [55] })
  assert.deepEqual(r.removed, [])
})

test('years, dates, clause numbers, list numbers and label digits are not figures', () => {
  const answer = [
    '1. Under the MDDA Bye-laws 2016 (G.O. dated 07.01.2022, 07 Jan 2022), clause 3.2.4.1, Table 8 and Note 2 apply [1].',
    '2. Side-2: as per the 2nd schedule [1].',
  ].join('\n')
  assert.deepEqual(unverifiedFigures({ answer, passages: [P1], question: 'setbacks' }), [])
})

test('table rows: a cell with an unfound figure is replaced, the header is left alone', () => {
  const answer = [
    '| Document | Year | Front setback | Status |',
    '|---|---|---|---|',
    '| MDDA 2023 | 2023 | 7.5 m [1] | Latest: applies |',
    '| MDDA 2011 | 2011 | 6.0 m [1] | Older edition |',
  ].join('\n')
  const r = verifyAnswerNumbers({ answer, passages: [P1], question: 'setback for 500 sq m commercial' })
  const lines = r.text.split('\n')
  assert.equal(lines[2], answer.split('\n')[2])
  assert.equal(lines[3], `| MDDA 2011 | 2011 | ${FIGURE_NOT_FOUND} | Older edition |`)
})

test('Hindi answers get the Hindi note; Devanagari figures are checked', () => {
  const r = verifyAnswerNumbers({ answer: 'मैदानी क्षेत्र में भू-आच्छादन ६५% है [1]। एफ0ए0आर0 २.५ है [1]।', passages: [P2], question: '200 वर्ग मीटर आवासीय भूखंड का एफएआर' })
  assert.deepEqual(r.removed.map((x) => x.figure), ['2.5'])
  assert.ok(r.text.includes('६५%'))
  assert.ok(r.text.includes('आंकड़ा उद्धृत दस्तावेज़ में नहीं मिला'))
})

test('sentences: decimals and "sq. m." do not split', () => {
  assert.deepEqual(sentencesOf('FAR is 1.5. Coverage is 50 sq. m. per unit. Done'), ['FAR is 1.5.', ' Coverage is 50 sq. m. per unit.', ' Done'])
})

test('"narrow 6 m road": a word ending in a reference word does not hide a figure', () => {
  const r = unverifiedFigures({ answer: 'On a narrow 6 m road the setback is 7.5 m [1].', passages: [P1], question: 'setback' })
  assert.deepEqual(r.map((x) => x.figure), ['6'])
})
