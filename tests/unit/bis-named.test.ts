import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { bisNamedOn, namesBisModel, stateBisCopies } from '../../lib/rag/bis-named'

describe('namesBisModel', () => {
  it('spots the BIS Standardized Development and Building Regulations by name', () => {
    assert.equal(namesBisModel('FAR as per the Standardized Development and Building Regulations 2023 for Punjab?'), true)
    assert.equal(namesBisModel('per the Kerala standardised building regulations 2023'), true)
    assert.equal(namesBisModel('What does SDBR say about setbacks?'), true)
    assert.equal(namesBisModel('BIS model regulations for UP: minimum plot?'), true)
    assert.equal(namesBisModel('SP 73 hill height'), true)
  })
  it('ignores ordinary questions', () => {
    assert.equal(namesBisModel('Front setback for a 250 sq m plot in Punjab?'), false)
    assert.equal(namesBisModel('Haryana building code 2017 FAR'), false)
  })
})

describe('stateBisCopies', () => {
  it('keeps only the chosen state\'s model copies', () => {
    const paths = ['/BIS/States/Punjab/p.pdf', '/BIS/States/Haryana/h.pdf', '/bye laws/punjab/rules.pdf']
    const stateOf = (p: string) => (p.includes('Punjab') || p.includes('punjab') ? 'Punjab' : p.includes('Haryana') ? 'Haryana' : null)
    const isModel = (p: string) => p.startsWith('/BIS/')
    assert.deepEqual(stateBisCopies(paths, 'Punjab', stateOf, isModel), ['/BIS/States/Punjab/p.pdf'])
  })
})

describe('bisNamedOn', () => {
  it('is off unless 1 or true', () => {
    const had = process.env.RAG_BIS_NAMED
    try {
      delete process.env.RAG_BIS_NAMED; assert.equal(bisNamedOn(), false)
      process.env.RAG_BIS_NAMED = '1'; assert.equal(bisNamedOn(), true)
    } finally { if (had === undefined) delete process.env.RAG_BIS_NAMED; else process.env.RAG_BIS_NAMED = had }
  })
})
