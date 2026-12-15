// Plan ST1.03.03 (RT1-12, RT2-16, RT3-14): hard = access + VERIFIED other-state exclusion, on every
// sub-query including the unscoped pass; everything else soft. Tests (1)-(8) of the plan; (8) is in
// retrieve-v2.test.ts (end to end through the fused list).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildScopePolicy, isVerifiedStateTag, passesFilter, softMultiplier } from '../../../lib/rag/v2/scope-policy'
import type { UnitPayload } from '../../../lib/rag/v2/types'

const doc = (path: string, extra: Partial<UnitPayload> = {}): UnitPayload =>
  ({ organizationId: 'trijya', server: 'bylaws', path, fileName: path.split('/').pop()!, chunkIndex: 0, text: 'x', ...extra })

const W0 = { state: 0, city: 0, docType: 0, status: 0, recency: 0 }

test('(1) a J&K question reaches the J&K BIS copy (no exclusion without a chosen state; unverified copies never excluded)', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', question: 'Parking norms for a model hospital in Jammu and Kashmir?' })
  const jk = doc('/bylaws/Jammu and Kashmir/Final Standardized Development and Building Regulations.pdf', { jurisdictionState: 'Jammu and Kashmir', docType: 'model_regulation' })
  assert.ok(passesFilter(jk, p.hard))
  assert.ok(p.scoped && passesFilter(jk, p.scoped))
  assert.equal(p.target.state, 'Jammu and Kashmir')
  assert.equal(p.target.chosen, false)
})

test('(2) loose Uttarakhand files are reachable with Uttarakhand chosen (untagged or unverified tags)', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'What is the FAR?' })
  for (const d of [
    doc('/utility data/bye laws/SHAMAN_BYE_LAWS.pdf'),
    doc('/utility data/bye laws/SINGLE_WINDOW.pdf', { jurisdictionState: 'Uttar Pradesh' }),
    doc('/utility data/bye laws/masterplan.pdf', { jurisdictionState: null }),
  ]) assert.ok(passesFilter(d, p.hard), d.path)
})

test('(3) a Central question reaches SWM 2016.pdf and ENS.pdf; a verified state document is excluded', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', area: 'central', question: 'Solid waste rules for a building?' })
  assert.ok(passesFilter(doc('/bylaws/Central/SWM 2016.pdf'), p.hard))
  assert.ok(passesFilter(doc('/bylaws/ENS.pdf', { docType: 'national_code' }), p.hard))
  assert.ok(!passesFilter(doc('/bylaws/UK/bylaws.pdf', { jurisdictionState: 'Uttarakhand', jurisdictionStateVerified: true }), p.hard))
  assert.ok(passesFilter(doc('/bylaws/UK/folder.pdf', { jurisdictionState: 'Uttarakhand' }), p.hard))
})

test('(4) access filter and verified exclusion are in the scoped AND the unscoped filter; the unscoped one has no preference', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'FAR for a hotel in Dehradun' })
  for (const f of [p.hard, p.scoped!]) {
    assert.deepEqual(f.must![0], { key: 'organizationId', match: { value: 'trijya' } })
    assert.equal(JSON.stringify(f.must_not), JSON.stringify(p.hard.must_not))
  }
  assert.equal(p.hard.should, undefined)
  assert.ok(!passesFilter(doc('/x.pdf', { organizationId: 'other' }), p.hard))
  // A folder ACL, when given, is part of the hard filter.
  const acl = buildScopePolicy({ organizationId: 'trijya', question: 'x', accessPaths: ['/a.pdf'] })
  assert.ok(passesFilter(doc('/a.pdf'), acl.hard))
  assert.ok(!passesFilter(doc('/b.pdf'), acl.hard))
})

test('(5) a VERIFIED other-state document is excluded when a state is chosen; the chosen state\'s is kept', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'FAR?' })
  assert.ok(!passesFilter(doc('/mp/bylaws.pdf', { jurisdictionState: 'Madhya Pradesh', jurisdictionStateVerified: true }), p.hard))
  assert.ok(passesFilter(doc('/uk/bylaws.pdf', { jurisdictionState: 'Uttarakhand', jurisdictionStateVerified: true }), p.hard))
})

test('(6) an UNVERIFIED wrong tag (Dehradun file tagged Madhya Pradesh) is not excluded, only softly penalised', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'FAR?' })
  const wrong = doc('/utility data/bye laws/MP 2041 Dehradun.pdf', { jurisdictionState: 'Madhya Pradesh' })
  assert.ok(passesFilter(wrong, p.hard))
  assert.equal(softMultiplier(wrong, p, W0, 0.5, null), 0.5)
  assert.equal(isVerifiedStateTag(wrong), false)
})

test('(7) the filter is identical whether a document\'s registry status is approved or unknown', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'FAR?' })
  for (const verified of [true, false, undefined]) {
    const a = doc('/mp.pdf', { jurisdictionState: 'Madhya Pradesh', jurisdictionStateVerified: verified, registryReview: 'approved', status: 'notified' })
    const b = { ...a, registryReview: 'proposed', status: 'unknown' }
    assert.equal(passesFilter(a, p.hard), passesFilter(b, p.hard))
  }
  assert.ok(!JSON.stringify(p).includes('registryReview'))
  assert.ok(!JSON.stringify(p).includes('approved'))
})

test('soft boosts: weights 0 change nothing; the unverified penalty applies only to a CHOSEN state', () => {
  const chosen = buildScopePolicy({ organizationId: 'trijya', chosenState: 'Uttarakhand', question: 'FAR?' })
  const inferred = buildScopePolicy({ organizationId: 'trijya', question: 'FAR in Uttarakhand?' })
  const other = doc('/x.pdf', { jurisdictionState: 'Uttar Pradesh' })
  assert.equal(softMultiplier(doc('/uk.pdf', { jurisdictionState: 'Uttarakhand' }), chosen, W0, 0.5, null), 1)
  assert.equal(softMultiplier(other, inferred, W0, 0.5, null), 1)
  assert.equal(softMultiplier(doc('/uk.pdf', { jurisdictionState: 'Uttarakhand' }), inferred, { ...W0, state: 0.2 }, 0.5, null), 1.2)
  assert.equal(softMultiplier(doc('/n.pdf', { year: 2020 }), inferred, { ...W0, recency: 1 }, 0.5, { min: 2010, max: 2030 }), 1.5)
})

test('"MP 2041 Dehradun": no hard state from the question text', () => {
  const p = buildScopePolicy({ organizationId: 'trijya', question: 'FAR for residential plot as per MP 2041 Dehradun' })
  assert.equal(p.exclusion.kind, 'none')
  assert.equal(p.hard.must_not, undefined)
})
