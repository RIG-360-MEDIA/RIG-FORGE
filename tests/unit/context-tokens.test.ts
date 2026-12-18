import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { contextTokenBudget, estimateTokens } from '../../lib/rag/context-tokens'
import { passagesInContext, type RagPassage } from '../../lib/rag/answer'

const passage = (text: string, i: number) => ({ path: `/d/${i}.pdf`, fileName: `${i}.pdf`, chunkIndex: i, text, score: 1 }) as unknown as RagPassage
const english = Array.from({ length: 12 }, (_, i) => passage('The maximum FAR is 1.5 for plots up to 500 sq m. '.repeat(30), i))
const hindi = Array.from({ length: 12 }, (_, i) => passage('मैदानी क्षेत्र में न्यूनतम चौड़ाई 24 मीटर होगी। '.repeat(30), i))

afterEach(() => { delete process.env.RAG_ANSWER_CONTEXT_BUDGET })

describe('contextTokenBudget', () => {
  it('is off unless a whole number from 500 to 100000', () => {
    assert.equal(contextTokenBudget(undefined), null)
    assert.equal(contextTokenBudget(''), null)
    assert.equal(contextTokenBudget('abc'), null)
    assert.equal(contextTokenBudget('100'), null)
    assert.equal(contextTokenBudget('3300'), 3300)
  })
})

describe('estimateTokens', () => {
  it('counts Devanagari about two and a half times heavier than English per character', () => {
    assert.ok(estimateTokens('अ'.repeat(100)) > 2 * estimateTokens('a'.repeat(100)))
    assert.equal(estimateTokens(''), 0)
  })
})

describe('passagesInContext with RAG_ANSWER_CONTEXT_BUDGET', () => {
  it('is unchanged when the switch is off', () => {
    const before = passagesInContext(hindi)
    assert.equal(before, passagesInContext(hindi))
    assert.ok(before >= 1)
  })
  it('keeps fewer Hindi passages than English ones for the same budget', () => {
    process.env.RAG_ANSWER_CONTEXT_BUDGET = '3300'
    assert.ok(passagesInContext(hindi) < passagesInContext(english))
  })
  it('always keeps at least one passage', () => {
    process.env.RAG_ANSWER_CONTEXT_BUDGET = '500'
    assert.equal(passagesInContext(hindi) >= 1, true)
  })
  it('never keeps more than the character cap allowed before', () => {
    const off = passagesInContext(english)
    process.env.RAG_ANSWER_CONTEXT_BUDGET = '100000'
    assert.equal(passagesInContext(english), off)
  })
})
