import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { registryAdditions, registryScopeAddOn } from '../../lib/rag/registry-scope-add'
import type { DocVersion, VersionIndex } from '../../lib/rag/versions'

function doc(path: string, jurisdictionState: string | null, docType: string | null): DocVersion {
  return { path, jurisdictionState, docType } as unknown as DocVersion
}

const index: VersionIndex = new Map([
  ['/bye laws/uk-root-rule.pdf', doc('/bye laws/uk-root-rule.pdf', 'Uttarakhand', 'other')],
  ['/bye laws/27 uttarakhand/mdda.pdf', doc('/bye laws/27 uttarakhand/mdda.pdf', 'Uttarakhand', 'bylaw')],
  ['/BIS/States/Uttarakhand/model.pdf', doc('/BIS/States/Uttarakhand/model.pdf', 'Uttarakhand', 'model_regulation')],
  ['/bye laws/26 up/up.pdf', doc('/bye laws/26 up/up.pdf', 'Uttar Pradesh', 'bylaw')],
  ['/bye laws/Solid Waste Management/swm.pdf', doc('/bye laws/Solid Waste Management/swm.pdf', null, 'gazette')],
  ['/By_Laws/ELECTRICAL CODES/nec.pdf', doc('/By_Laws/ELECTRICAL CODES/nec.pdf', null, 'national_code')],
  ['/By_Laws/loose-note.pdf', doc('/By_Laws/loose-note.pdf', null, null)],
  ['/By_Laws/book.pdf', doc('/By_Laws/book.pdf', null, 'other')],
])
const all = [...index.keys(), '/unknown/not-in-registry.pdf']

describe('registryScopeAddOn', () => {
  it('is on only for 1 or true', () => {
    assert.equal(registryScopeAddOn(undefined), false)
    assert.equal(registryScopeAddOn('0'), false)
    assert.equal(registryScopeAddOn('1'), true)
    assert.equal(registryScopeAddOn('TRUE'), true)
  })
})

describe('registryAdditions', () => {
  it('adds the state\'s own documents that the folder list missed, never BIS model copies or other states', () => {
    const have = new Set(['/bye laws/27 uttarakhand/mdda.pdf'])
    assert.deepEqual(registryAdditions(index, all, have, { state: 'Uttarakhand' }), ['/bye laws/uk-root-rule.pdf'])
  })

  it('adds national documents with no state to Central, not loose or unknown files', () => {
    assert.deepEqual(registryAdditions(index, all, new Set(), { central: true }), [
      '/bye laws/Solid Waste Management/swm.pdf',
      '/By_Laws/ELECTRICAL CODES/nec.pdf',
    ])
  })

  it('adds nothing with an empty registry or no target', () => {
    assert.deepEqual(registryAdditions(new Map(), all, new Set(), { state: 'Uttarakhand' }), [])
    assert.deepEqual(registryAdditions(index, all, new Set(), {}), [])
  })
})
