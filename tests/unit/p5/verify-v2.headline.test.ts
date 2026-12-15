// Plan ST5.09.03 (HARD, RT1-19): a flagged figure is never the headline; unverified-headline rate = 0.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { guardCounts, verifyV2 } from '../../../lib/rag/answer-v2/verify-v2'
import { FIXTURES } from './verify-v2.fixtures'

test('verify-v2.headline: the GNIDA 10%-from-the-wrong-column draft is never shown as the headline', () => {
  const f = FIXTURES.find((x) => x.id === 'gnida-abadi-coverage-wrong-column')!
  const r = verifyV2(f.input)
  assert.equal(r.headlineFlagged, true)
  assert.equal(r.shape, 'abstain')
  const firstPara = r.text.split('\n\n')[0]!
  assert.doesNotMatch(firstPara, /10%/)
  assert.match(firstPara, /could not be confirmed/)
  assert.match(r.text, /\*\*Could not verify:\*\* .*10% \[1\]/)
  assert.equal(guardCounts(f.input.answer, r).unverifiedHeadline, false)
  assert.deepEqual(guardCounts(f.input.answer, r).deletions, [])
})

test('verify-v2.headline: a heading before the answer line does not hide the headline', () => {
  const r = verifyV2({
    question: 'FAR for 200 sq m residential in Dehradun',
    answer: '**The answer**\nThe FAR is 2.5 [1].\n\n**Details**\n- Row 150-250 sq m [1].',
    passages: [{ text: 'Residential 150-250 sq m: FAR 1.6.', values: 'FAR 1.6' }],
  })
  assert.equal(r.shape, 'abstain')
  assert.doesNotMatch(r.text.split('\n\n')[0]!, /2\.5/)
})

test('verify-v2.headline: Hindi answers switch shape in Hindi', () => {
  const r = verifyV2({
    question: 'देहरादून में 200 वर्ग मीटर आवासीय प्लॉट का एफ.ए.आर.',
    answer: 'एफ.ए.आर. 2.5 है [1]।',
    passages: [{ text: 'आवासीय 150-250 वर्ग मीटर: एफ.ए.आर. 1.6', values: 'FAR 1.6' }],
  })
  assert.equal(r.shape, 'abstain')
  assert.match(r.text, /पुष्ट नहीं हो सका/)
})

test('verify-v2.headline: across the regression set, unverified-headline count is 0', () => {
  for (const f of FIXTURES) assert.equal(guardCounts(f.input.answer, verifyV2(f.input)).unverifiedHeadline, false, f.id)
})
