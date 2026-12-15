// REGISTRY_APPROVAL_V2 (plan P2 ST2.03.03 d, h): with the flag off the
// version index (and so the state scope) is exactly today's; with it on, a
// filter field nobody approved is no hard filter any more (the folder scope
// and its preferred boost decide), and an approved value is used as reviewed.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyApprovedFields, approvalV2Enabled } from '../../lib/registry/query-view'
import { registryStateScope, type DocVersion, type VersionIndex } from '../../lib/rag/versions'

const v = (path: string, over: Partial<DocVersion>): DocVersion => ({
  path, fileName: path, docId: path, familyId: path, status: 'notified', effectiveFrom: null, year: null, dateSource: null, superseded: false,
  supersededByName: null, amendedByNames: [], latestInFamily: true, copyOf: null, jurisdictionState: null, jurisdictionCity: null, docType: 'bylaw', ...over,
})

const index: VersionIndex = new Map([
  ['/UK/a.pdf', v('/UK/a.pdf', { jurisdictionState: 'Uttar Pradesh' })],   // folder says UK, registry (unreviewed) says UP
  ['/UK/b.pdf', v('/UK/b.pdf', { jurisdictionState: 'Uttarakhand' })],
  ['/UK/bis.pdf', v('/UK/bis.pdf', { docType: 'model_regulation' })],
])
const paths = [...index.keys()]

test('flag off: the index is returned as it is (same object), scope identical to today', () => {
  delete process.env.REGISTRY_APPROVAL_V2
  assert.equal(approvalV2Enabled(), false)
  assert.deepEqual(registryStateScope(index, paths, 'Uttarakhand'), ['/UK/b.pdf'])
})

test('flag on: an unreviewed state is not a hard filter; an approved one is', () => {
  const approved = new Map<string, Record<string, unknown>>([
    ['/UK/b.pdf', { jurisdictionState: 'Uttarakhand' }],
    ['/UK/bis.pdf', { docType: 'model_regulation' }],
  ])
  const view = applyApprovedFields(index, approved)
  assert.notEqual(view, index)
  assert.equal(view.get('/UK/a.pdf')!.jurisdictionState, null, 'unreviewed: no longer filters')
  assert.equal(view.get('/UK/b.pdf')!.jurisdictionState, 'Uttarakhand')
  assert.equal(view.get('/UK/a.pdf')!.docType, null)
  assert.deepEqual(registryStateScope(view, paths, 'Uttarakhand'), ['/UK/a.pdf', '/UK/b.pdf'], 'the approved model text still leaves')
  // The input is not changed.
  assert.equal(index.get('/UK/a.pdf')!.jurisdictionState, 'Uttar Pradesh')
})

test('flag on: an approved value differing from the payload is the one used', () => {
  const view = applyApprovedFields(index, new Map([['/UK/a.pdf', { jurisdictionState: 'Uttarakhand', jurisdictionCity: 'Dehradun' }]]))
  assert.equal(view.get('/UK/a.pdf')!.jurisdictionState, 'Uttarakhand')
  assert.equal(view.get('/UK/a.pdf')!.jurisdictionCity, 'Dehradun')
})
