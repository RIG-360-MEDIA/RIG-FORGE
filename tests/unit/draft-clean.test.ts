// RC1/RC4 (9 Dec 2026): a draft with nothing the code can fault is final; only a faulted one is cross-checked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftIsClean, finalBylawsAnswer, type RagPassage, type RagRetrieval } from '../../lib/rag/answer'

const passage = (n: number, text: string): RagPassage => ({ server: 'WD', path: `/Bylaws/doc${n}.pdf`, fileName: `doc${n}.pdf`, chunkIndex: n, score: 0.9, text })
const r: RagRetrieval = {
  source: 'bylaws', query: 'far for 150 sq m', requirement: null, allMatched: true,
  passages: [passage(1, 'Table 4. Plot up to 150 sq m: FAR 1.75, ground coverage 65%.'), passage(2, 'Front setback 3.0 m for plots up to 150 sq m.')],
}
const Q = 'FAR and coverage for a 150 sq m plot?'

test('a cited draft whose figures are all in its passages is clean', () => {
  assert.equal(draftIsClean('The FAR is **1.75** and coverage **65%** for plots up to 150 sq m [1].', r, Q), true)
})

test('uncited, wrong-figure and absence-claim drafts are not clean', () => {
  assert.equal(draftIsClean('The FAR is 1.75 for plots up to 150 sq m.', r, Q), false)
  assert.equal(draftIsClean('The FAR is 2.25 for plots up to 150 sq m [1].', r, Q), false)
  assert.equal(draftIsClean('The FAR is 1.75 [1]. The 2008 edition has no such row.', r, Q), false)
})

test('the final answer never states an absence claim', () => {
  const out = finalBylawsAnswer('The FAR is 1.75 [1]. The 2008 edition has no such row.', r, Q)
  assert.ok(!/no such row/.test(out))
  assert.match(out, /passages searched do not show this/)
})

// Red team 9 Dec (BLOCKER, MAJOR 2): which drafts still go to the check, and what it is told.
import { buildVerifyMessages, reviewDraft } from '../../lib/rag/answer'

test('a draft citing a rescued passage is never final unchecked', () => {
  const rr: RagRetrieval = { ...r, allMatched: false, rescued: true, passages: [{ ...r.passages[0]!, rescued: true }, r.passages[1]!] }
  assert.equal(draftIsClean('The FAR is **1.75** for plots up to 150 sq m [1].', rr, Q), false)
  assert.ok(reviewDraft('The FAR is **1.75** for plots up to 150 sq m [1].', rr, Q).reasons.includes('cites a rescued passage'))
  // Citing only the matched passage of a partly rescued retrieval is fine.
  assert.equal(draftIsClean('Front setback **3.0 m** [2].', { ...rr, allMatched: true }, Q), true)
})

test('a draft with no figure goes to the check', () => {
  assert.equal(draftIsClean('Yes, the table for small plots applies [1].', r, Q), false)
  assert.ok(reviewDraft('Yes, the table for small plots applies [1].', r, Q).reasons.includes('states no figure'))
})

test('a draft citing a superseded, model or draft document goes to the check', () => {
  const sup: RagRetrieval = { ...r, passages: [{ ...r.passages[0]!, superseded: true }, r.passages[1]!] }
  assert.equal(draftIsClean('The FAR is **1.75** [1].', sup, Q), false)
  const model: RagRetrieval = { ...r, passages: [{ ...r.passages[0]!, fileName: 'Model Building Bye-Laws 2016.pdf' }, r.passages[1]!] }
  assert.equal(draftIsClean('The FAR is **1.75** [1].', model, Q), false)
  const draftDoc: RagRetrieval = { ...r, passages: [{ ...r.passages[0]!, docStatus: 'draft' }, r.passages[1]!] }
  assert.equal(draftIsClean('The FAR is **1.75** [1].', draftDoc, Q), false)
})

test('figures not in the cited passage are named to the check', () => {
  const review = reviewDraft('The FAR is 2.25 for plots up to 150 sq m [1].', r, Q)
  assert.deepEqual(review.unverified, ['2.25'])
  const msgs = buildVerifyMessages(r, Q, 'The FAR is 2.25 [1].', 'Org', [], [], review.unverified)
  const sys = String(msgs[0]!.content)
  assert.match(sys, /not printed in the passage the draft cites: 2\.25/)
})
