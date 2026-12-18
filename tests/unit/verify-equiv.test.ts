import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { unverifiedFigures, verifyAnswerNumbers, verifyEquivOn } from '../../lib/rag/verify-numbers'

const haryana = [{ text: 'Plot area | Ground coverage | Basement | FAR', matchedRow: 'Above 250 to 350 square metres 60% Single level 130 % 15.0' }]
const tn = [{ text: 'Floor area above 50 sq.m and upto 75 sq.m 1 car space for every 2 dwelling units and 1 Two Wheeler space for every dwelling unit' }]
const q = 'FAR and ground coverage for a 300 sqm plot?'

afterEach(() => { delete process.env.RAG_VERIFY_EQUIV })

describe('verifyEquivOn', () => {
  it('is off unless 1 or true', () => {
    assert.equal(verifyEquivOn(undefined), false)
    assert.equal(verifyEquivOn('0'), false)
    assert.equal(verifyEquivOn('1'), true)
    assert.equal(verifyEquivOn('TRUE'), true)
  })
})

describe('with RAG_VERIFY_EQUIV off (as before)', () => {
  it('replaces a ratio written for a percentage', () => {
    const r = verifyAnswerNumbers({ answer: 'The maximum FAR is 1.3 [1].', passages: haryana, question: q })
    assert.match(r.text, /figure not found/i)
  })
})

describe('with RAG_VERIFY_EQUIV on', () => {
  it('accepts a percentage written as a ratio, from the cited passage only', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    assert.deepEqual(unverifiedFigures({ answer: 'The maximum FAR is 1.3 [1].', passages: haryana, question: q }), [])
    assert.deepEqual(unverifiedFigures({ answer: 'The maximum FAR is 1.30 and coverage 60% [1].', passages: haryana, question: q }), [])
  })
  it('still replaces a figure that is in no passage', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const bad = unverifiedFigures({ answer: 'The maximum FAR is 1.5 [1].', passages: haryana, question: q })
    assert.deepEqual(bad.map((b) => b.figure), ['1.5'])
    assert.deepEqual(unverifiedFigures({ answer: 'The maximum FAR is 2.6 [1].', passages: haryana, question: q }).map((b) => b.figure), ['2.6'])
  })
  it('does not take a ratio from a passage the sentence does not cite', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const two = [{ text: 'nothing here' }, ...haryana]
    assert.deepEqual(unverifiedFigures({ answer: 'The maximum FAR is 1.3 [1].', passages: two, question: q }).map((b) => b.figure), ['1.3'])
  })
  it('accepts a division the sentence states: 1 car per 2 flats is 0.5 per flat', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    assert.deepEqual(unverifiedFigures({ answer: '1 car space for every 2 flats, i.e. 0.5 per flat [1].', passages: tn, question: 'parking for a 60 sq m flat?' }), [])
  })
  it('does not accept an unrelated figure beside a restatement', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const bad = unverifiedFigures({ answer: '1 car space for every 2 flats, i.e. 0.7 per flat [1].', passages: tn, question: 'parking for a 60 sq m flat?' })
    assert.deepEqual(bad.map((b) => b.figure), ['0.7'])
  })
})

describe('RAG_VERIFY_EQUIV: computed figures, conversions, file names', () => {
  const meghalaya = [{ text: 'Residential Bungalow', matchedRow: '1. Residential Bungalow 2.0 50% 4 15 mts' }]
  it('lets the headline state a result that the worked example computes from verified figures', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const answer = ['**The answer**', 'You can build 800 sq m in total and a 200 sq m footprint [1].', '**Worked example**', '- Floor area = 400 sq m × 2.0 = 800 sq m [1]', '- Footprint = 400 sq m × 50% = 200 sq m [1]'].join('\n')
    assert.deepEqual(unverifiedFigures({ answer, passages: meghalaya, question: '400 sq m bungalow plot: floor area and footprint?' }), [])
  })
  it('still removes the headline figure when no worked example computes it', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const bad = unverifiedFigures({ answer: 'You can build 900 sq m in total [1].\n- Floor area = 400 sq m × 2.0 = 800 sq m [1]', passages: meghalaya, question: '400 sq m bungalow plot: floor area?' })
    assert.deepEqual(bad.map((b) => b.figure), ['900'])
  })
  it('accepts exact unit conversions, not near misses', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const township = [{ text: 'Township in the plains: minimum 20.00 ha, maximum 40.00 ha' }]
    const q50 = 'I have 50 acres in the plains: which category?'
    assert.deepEqual(unverifiedFigures({ answer: '50 acres is about 20.23 ha, so it is a Township [1].', passages: township, question: q50 }), [])
    assert.deepEqual(unverifiedFigures({ answer: '50 acres is about 21.5 ha, so it is a Township [1].', passages: township, question: q50 }).map((b) => b.figure), ['21.5'])
  })
  it('ignores digits in file names', () => {
    process.env.RAG_VERIFY_EQUIV = '1'
    const r = verifyAnswerNumbers({ answer: '**Source:** News20170615_172947.pdf, year 2017 [1]\nThe FAR is 130% [1].', passages: haryana, question: q })
    assert.equal(r.removed.length, 0)
  })
  it('keeps file-name behaviour unchanged when the switch is off', () => {
    const r = verifyAnswerNumbers({ answer: '**Source:** News20170615_172947.pdf [1]', passages: haryana, question: q })
    assert.equal(r.removed.length > 0, true)
  })
})
