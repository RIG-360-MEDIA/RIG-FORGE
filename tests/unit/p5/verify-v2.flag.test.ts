// Plan ST5.09.03: flag, never delete; label unconfirmed non-headline figures; derived figures are not invented (M-GEN-05).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { guardCounts, repairIssues, verifyV2, verifyWithRepair } from '../../../lib/rag/answer-v2/verify-v2'

const passages = [{ text: 'Residential 150-250 sq m: ground coverage 60%, FAR 1.6. Note: parking 1 ECS per 100 sq m.', values: 'Ground coverage 60%, FAR 1.6' }]
const question = 'FAR and coverage for a 200 sq m residential plot in Dehradun'

test('verify-v2.flag: a non-headline unconfirmed figure is labelled in place, nothing removed', () => {
  const answer = 'For a 200 sq m residential plot the FAR is 1.6 [1].\n\n- Ground coverage: 65% [1].\n- Parking: 1 ECS per 100 sq m [1].'
  const r = verifyV2({ answer, passages, question })
  assert.equal(r.shape, 'labelled')
  assert.equal(r.headlineFlagged, false)
  assert.match(r.text, /Ground coverage: 65% \[1\]\. _\(unconfirmed figure: not in the cited row\)_/)
  assert.match(r.text, /FAR is 1\.6 \[1\]\./)
  assert.match(r.text, /Parking: 1 ECS per 100 sq m \[1\]\./)
  assert.deepEqual(guardCounts(answer, r).deletions, [])
})

test('verify-v2.flag: calculator outputs and rule values are confirmed figures', () => {
  const answer = 'The FAR is 1.6 [1].\n\n- Built-up area: 320 sq m (computed by the system) [1].'
  assert.equal(verifyV2({ answer, passages, question, calcOutputs: [320] }).flags.length, 0)
  assert.equal(verifyV2({ answer, passages, question, ruleValues: [320] }).flags.length, 0)
  const invented = verifyV2({ answer, passages, question })
  assert.equal(invented.flags.length, 1)
  assert.deepEqual(guardCounts(answer, invented).invented, ['320'])
})

test('verify-v2.flag (M-GEN-05): a derived figure re-computed by the verifier is not invented; one that does not re-compute is', () => {
  const ok = 'The FAR is 1.6 [1], so on 200 sq m the built-up area is 200 × 1.6 = 320 sq m [1].'
  assert.equal(verifyV2({ answer: ok, passages, question }).flags.length, 0)
  const bad = 'The FAR is 1.6 [1], so on 200 sq m the built-up area is 200 × 1.6 = 340 sq m [1].'
  const r = verifyV2({ answer: bad, passages, question })
  assert.deepEqual(r.flags.map((f) => f.figure), ['340'])
})

test('verify-v2.flag: the repair reasons name the figure and what the row gives', () => {
  const r = verifyV2({ answer: 'The FAR is 1.6 [1].\n\n- Coverage 65% [1].', passages, question })
  const issues = repairIssues(r.flags)
  assert.equal(issues.length, 1)
  assert.match(issues[0]!, /"65".*not in the cited row.*the cited row gives Ground coverage 60/)
})

test('verify-v2.flag: exactly one repair pass; a repaired answer is verified again', async () => {
  let calls = 0
  const out = await verifyWithRepair({ answer: 'The FAR is 1.6 [1].\n\n- Coverage 65% [1].', passages, question }, async () => {
    calls++
    return 'The FAR is 1.6 [1].\n\n- Coverage 60% [1].'
  })
  assert.equal(calls, 1)
  assert.equal(out.repaired, true)
  assert.equal(out.flags.length, 0)
  let calls2 = 0
  const still = await verifyWithRepair({ answer: 'The FAR is 1.6 [1].\n\n- Coverage 65% [1].', passages, question }, async () => { calls2++; return 'The FAR is 1.6 [1].\n\n- Coverage 66% [1].' })
  assert.equal(calls2, 1)
  assert.equal(still.flags.length, 1, 'still flagged after the one repair: labelled, not repaired again')
  const none = await verifyWithRepair({ answer: 'The FAR is 1.6 [1].', passages, question }, async () => { throw new Error('should not be called') })
  assert.equal(none.repaired, false)
})
