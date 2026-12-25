// Is it a yes? A hint from plain words, in three ways of writing: never "approved" where there is a no, a condition or a question.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hintOf, wantsYes, type Hint } from '../../../lib/coworkers/reply-hint'
import { aboutKey } from '../../../lib/coworkers/reply-watch'

const all = (want: Hint, texts: readonly string[]): void => { for (const t of texts) assert.equal(hintOf(t).hint, want, t) }

test('a plain yes', () => {
  all('approved', ['Approved.', 'Dear Asha,\nQ-184 is approved.\nRegards\nRavi', 'Please go ahead.', 'We accept your quotation.', 'No objection from our side.', 'Looks good. Please proceed.', 'Q-184 manzoor hai', 'theek hai, kar do', 'क्यू-184 स्वीकृत है।', 'मंजूर है', 'ठीक है, आगे बढ़ें', 'कोई आपत्ति नहीं है।'])
})

test('a plain no', () => {
  all('declined', ['Not approved.', 'We cannot approve this.', 'Rejected.', 'I don’t accept these rates.', 'Please do not proceed.', 'Keep it on hold.', 'manzoor nahi hai', 'अस्वीकृत', 'मंजूर नहीं है', 'Sorry, we have to decline.'])
})

test('a condition, a question, something for later, or both: not clear', () => {
  all('unclear', [
    'Approved, subject to 5% less.', 'Approved. But change the slab first.', 'I will approve it tomorrow.', 'Has he approved?', 'Approved?', 'It will be approved after the site visit.', 'Sent for approval.', 'We are waiting for approval.', 'Approved only for phase 1.', 'If the client agrees, go ahead.',
    'Seen, thanks.', 'Will check and revert.', '', 'Regards\nRavi', 'manzoor hai lekin rate kam karo', 'अगर रेट कम हो तो मंजूर है', 'स्वीकृत, लेकिन पहले स्लैब बदलें', 'The slab is approved. The stairs are not approved.', 'kya approved hai?', 'I have not seen it', 'Nobody has approved it', 'No one approved this.',
  ])
})

test('the sentence that decides is the one that is shown, word for word', () => {
  assert.equal(hintOf('Dear Asha,\nThank you for the offer. Q-184 is approved. We meet on Monday.\nRavi').sentence, 'Q-184 is approved.')
  assert.equal(hintOf('Hello,\nthanks for the drawings. We cannot approve the rate.').sentence, 'We cannot approve the rate.')
  assert.equal(hintOf('Hello Asha,\nI am on site today.').sentence, 'I am on site today.')
  assert.equal(hintOf('x'.repeat(5000)).sentence.length, 400)
})

test('does the person wait for a yes, or for any answer?', () => {
  assert.deepEqual(['Wait for Ravi’s approval of Q-184', 'Ravi ki manzoori ka intezaar karo', 'रवि की मंजूरी का इंतज़ार करो', 'Tell me when Meera answers about the slab', 'Wait for his reply on Q-184'].map(wantsYes), [true, true, true, false, false])
})

test('Q-184 is Q184 and q 184, and never Q-1840 or FAQ-184', () => {
  const k = aboutKey('Q-184')!
  assert.deepEqual(['Re: Q-184', 'q184 ok', 'Q 184.', 'Q/184', '(Q-184)', 'Q-1840', 'FAQ-184', 'Q-18', 'Q-1 84'].map((t) => k.test(t)), [true, true, true, true, true, false, false, false, false])
  assert.equal(aboutKey('स्लैब ड्राइंग')!.test('कल की स्लैब  ड्राइंग देखें'), true)
  assert.equal(aboutKey('slab')!.test('slabs'), false)
  assert.equal(aboutKey(' - '), null)
})
