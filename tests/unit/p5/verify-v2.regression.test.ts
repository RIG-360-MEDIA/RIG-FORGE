// Plan ST5.09.01 (HARD): the regression set fails on the current verifier and passes on v2.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkFiguresV2, verifyV2 } from '../../../lib/rag/answer-v2/verify-v2'
import { unverifiedFigures } from '../../../lib/rag/verify-numbers'
import { FIXTURES } from './verify-v2.fixtures'

test('ST5.09.01: the current verifier (v1) fails the set: it passes a wrong-column figure or removes a correct one', () => {
  const v1Failures = FIXTURES.filter((f) => {
    const removed = unverifiedFigures(f.input).map((u) => u.figure)
    const wronglyRemoved = f.keep.some((k) => removed.includes(k))
    const wronglyPassed = f.flag.some((k) => !removed.includes(k))
    return wronglyRemoved || wronglyPassed
  }).map((f) => f.id)
  // Recorded for the evidence file verify-regression-before.txt.
  console.log('v1 fails on:', v1Failures.join(', '))
  assert.ok(v1Failures.includes('gnida-abadi-coverage-wrong-column'))
  assert.ok(v1Failures.length >= 2)
})

test('ST5.09.01: verifier v2 passes every item: correct figures kept unflagged, wrong ones flagged', () => {
  for (const f of FIXTURES) {
    const checks = checkFiguresV2(f.input)
    const flagged = checks.filter((c) => c.flag).map((c) => c.figure)
    for (const k of f.keep) assert.ok(!flagged.includes(k), `${f.id}: ${k} must not be flagged (${JSON.stringify(checks)})`)
    for (const k of f.flag) assert.ok(flagged.includes(k), `${f.id}: ${k} must be flagged (${JSON.stringify(checks)})`)
  }
})

test('ST5.09.01: v2 never deletes a figure (correct-figure deletions = 0)', () => {
  for (const f of FIXTURES) {
    const out = verifyV2(f.input).text
    for (const k of [...f.keep, ...f.flag]) assert.ok(out.includes(k), `${f.id}: ${k} missing from ${out}`)
  }
})
