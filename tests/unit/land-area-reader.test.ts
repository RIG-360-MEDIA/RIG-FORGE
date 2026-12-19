import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeQuery, isConstrained, landAreaReaderOn, withoutSchemeLandAreas } from '../../lib/rag/query-match'

afterEach(() => { delete process.env.RAG_LAND_AREA_READER })

const hindi = 'मेरे पास मैदानी क्षेत्र में 50 एकड़ ज़मीन है। UAVP की 2022 की योजना के अंतर्गत क्या यह नेबरहुड, टाउनशिप या स्पेशल टाउनशिप की श्रेणी में आती है?'
const roman = 'Mere paas maidani ilaake me 50 acre zameen hai. UAVP ki 2022 ki scheme ke tahat kya ye neighbourhood, township ya special township me aati hai?'

describe('landAreaReaderOn', () => {
  it('is off unless 1 or true', () => {
    assert.equal(landAreaReaderOn(undefined), false)
    assert.equal(landAreaReaderOn('1'), true)
  })
})

describe('withoutSchemeLandAreas', () => {
  it('blanks an acre or hectare area in a township question, and only there', () => {
    assert.equal(withoutSchemeLandAreas('50 acres township?').includes('50'), false)
    assert.equal(withoutSchemeLandAreas('20 hectare neighbourhood scheme').includes('20'), false)
    assert.equal(withoutSchemeLandAreas('group housing on 2 acres: FAR?'), 'group housing on 2 acres: FAR?')
    assert.equal(withoutSchemeLandAreas('township in a 500 sq m plot').includes('500'), true)
  })
})

describe('analyzeQuery with RAG_LAND_AREA_READER', () => {
  it('reads 50 acres as a plot size when the switch is off (as before)', () => {
    assert.ok((analyzeQuery(hindi).area ?? 0) > 200000)
    assert.ok((analyzeQuery(roman).area ?? 0) > 200000)
  })
  it('does not, in a township question, when it is on', () => {
    process.env.RAG_LAND_AREA_READER = '1'
    assert.equal(analyzeQuery(hindi).area, null)
    assert.equal(analyzeQuery(roman).area, null)
  })
  it('still reads a plot in acres in an ordinary question', () => {
    process.env.RAG_LAND_AREA_READER = '1'
    assert.ok((analyzeQuery('FAR for a school on a 2 acre plot?').area ?? 0) > 8000)
    assert.ok(isConstrained(analyzeQuery('FAR for a school on a 2 acre plot?')))
  })
  it('does not change a question without land-scheme words', () => {
    process.env.RAG_LAND_AREA_READER = '1'
    assert.equal(analyzeQuery('rear setback for a 250 sq m plot').area, 250)
  })
})

import { landAreaHint } from '../../lib/rag/query-match'
describe('landAreaHint', () => {
  it('gives the exact conversion in a township question, only with the switch on', () => {
    assert.equal(landAreaHint(roman), '')
    process.env.RAG_LAND_AREA_READER = '1'
    assert.equal(landAreaHint(roman), '50 acres = 20.23 hectares')
    assert.equal(landAreaHint(hindi), '50 acres = 20.23 hectares')
    assert.equal(landAreaHint('25 hectares township plains?'), '25 hectares = 61.78 acres')
  })
  it('is empty without a township word or without an area', () => {
    process.env.RAG_LAND_AREA_READER = '1'
    assert.equal(landAreaHint('FAR for a school on a 2 acre plot?'), '')
    assert.equal(landAreaHint('township rules?'), '')
  })
})
