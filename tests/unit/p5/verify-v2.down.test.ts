// Plan section 5 (failure): verifier down -> the answer is shown with an "unverified" label, never hidden.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { verifyV2Safe, verifyWithRepair } from '../../../lib/rag/answer-v2/verify-v2'

const input = { answer: 'The FAR is 1.6 [1].', passages: [{ text: 'FAR 1.6' }], question: 'FAR?' }

test('verify-v2.down: a verifier that throws leaves the answer, labelled unverified', () => {
  const r = verifyV2Safe(input, () => { throw new Error('claimcheck timeout') })
  assert.equal(r.unverified, true)
  assert.match(r.text, /^The FAR is 1\.6 \[1\]\./)
  assert.match(r.text, /could not be checked \(verifier unavailable\)/)
})

test('verify-v2.down: Hindi label for a Hindi question', () => {
  const r = verifyV2Safe({ ...input, question: 'एफएआर कितना है?' }, () => { throw new Error('x') })
  assert.match(r.text, /अपुष्ट मानें/)
})

test('verify-v2.down: a repair call that fails leaves the first draft, labelled', async () => {
  const r = await verifyWithRepair({ answer: 'The FAR is 2.0 [1].', passages: [{ text: 'FAR 1.6', values: 'FAR 1.6' }], question: 'FAR?' }, async () => { throw new Error('provider down') })
  assert.equal(r.repaired, false)
  assert.equal(r.shape, 'abstain')
  assert.match(r.text, /2\.0/)
})
