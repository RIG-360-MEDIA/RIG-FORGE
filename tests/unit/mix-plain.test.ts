import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { matcherMixKeep, mixWithPlain } from '../../lib/rag/mix-plain'

const key = (s: string) => s

describe('matcherMixKeep', () => {
  it('is off unless a positive whole number is set', () => {
    assert.equal(matcherMixKeep(undefined), 0)
    assert.equal(matcherMixKeep(''), 0)
    assert.equal(matcherMixKeep('0'), 0)
    assert.equal(matcherMixKeep('-2'), 0)
    assert.equal(matcherMixKeep('2.5'), 0)
    assert.equal(matcherMixKeep('abc'), 0)
    assert.equal(matcherMixKeep(' 4 '), 4)
  })
})

describe('mixWithPlain', () => {
  it('keeps the first rows, fills from plain search, then the remaining rows', () => {
    const rows = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']
    const plain = ['p1', 'p2', 'p3', 'p4', 'p5']
    assert.deepEqual(mixWithPlain(rows, plain, 4, 8, key), ['r1', 'r2', 'r3', 'r4', 'p1', 'p2', 'p3', 'p4'])
  })

  it('shows each passage once when plain search repeats a matched row', () => {
    assert.deepEqual(mixWithPlain(['a', 'b'], ['b', 'c', 'a', 'd'], 2, 8, key), ['a', 'b', 'c', 'd'])
  })

  it('falls back to the remaining rows when plain search is short', () => {
    assert.deepEqual(mixWithPlain(['r1', 'r2', 'r3', 'r4', 'r5'], ['p1'], 2, 8, key), ['r1', 'r2', 'p1', 'r3', 'r4', 'r5'])
  })

  it('never exceeds max and does not change its inputs', () => {
    const rows = ['r1', 'r2', 'r3']
    const plain = ['p1', 'p2', 'p3']
    const out = mixWithPlain(rows, plain, 1, 3, key)
    assert.deepEqual(out, ['r1', 'p1', 'p2'])
    assert.deepEqual(rows, ['r1', 'r2', 'r3'])
    assert.deepEqual(plain, ['p1', 'p2', 'p3'])
  })
})
