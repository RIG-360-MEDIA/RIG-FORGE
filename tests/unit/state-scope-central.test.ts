// F-01: RAG_STATE_INCLUDES_CENTRAL. Off (default): a state search is its own documents only.
// On: its own documents first (preferred) plus central ones; never other states or BIS state copies.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { stateScope, stateIncludesCentral } from '../../lib/rag/regions'
import { registryStateScope, type VersionIndex } from '../../lib/rag/versions'
import { stateScopeLine, stateVerifyScopeLine } from '../../lib/rag/state-prompt'
import { stateLabel } from '../../lib/rag/answer'
import type { RagPassage } from '../../lib/rag/answer'

const UP = 'Uttar Pradesh/UP Bye Laws 2008.pdf'
const UP_BIS = 'Uttar Pradesh/Standardized Development and Building Regulations 2023.pdf'
const PB = 'Punjab/Punjab Bye Laws.pdf'
const NBC = 'CENTRAL/NBC 2016 Part 4.pdf'
const MBBL = 'TCPO MBBL 2016.pdf'
const MASTER = 'Standardized Development and Building Regulations 2023.pdf'
const PATHS = [UP, UP_BIS, PB, NBC, MBBL, MASTER]

test('flag grammar: only 1/true turn it on', () => {
  assert.equal(stateIncludesCentral({}), false)
  assert.equal(stateIncludesCentral({ RAG_STATE_INCLUDES_CENTRAL: '0' }), false)
  assert.equal(stateIncludesCentral({ RAG_STATE_INCLUDES_CENTRAL: '1' }), true)
  assert.equal(stateIncludesCentral({ RAG_STATE_INCLUDES_CENTRAL: ' TRUE ' }), true)
})

test('flag off: state scope is its own documents only', () => {
  const s = stateScope(PATHS, 'Uttar Pradesh', false)
  assert.deepEqual(s.paths, [UP])
  assert.deepEqual([...s.preferred], [UP])
})

test('flag on: own + central, preferred = own only', () => {
  const s = stateScope(PATHS, 'Uttar Pradesh', true)
  assert.deepEqual(new Set(s.paths), new Set([UP, NBC, MBBL, MASTER]))
  assert.ok(!s.paths.includes(PB), 'other state excluded')
  assert.ok(!s.paths.includes(UP_BIS), 'BIS state copy excluded')
  assert.deepEqual([...s.preferred], [UP])
})

test('flag on: a state with no own documents stays empty', () => {
  const s = stateScope([UP_BIS, NBC, MBBL], 'Uttar Pradesh', true)
  assert.deepEqual(s.paths, [])
  assert.equal(s.preferred.size, 0)
  assert.deepEqual(stateScope(PATHS, 'Goa', true).paths, [])
})

test('default reads the env (off when unset)', () => {
  const prev = process.env.RAG_STATE_INCLUDES_CENTRAL
  try {
    delete process.env.RAG_STATE_INCLUDES_CENTRAL
    assert.deepEqual(stateScope(PATHS, 'Uttar Pradesh').paths, [UP])
    process.env.RAG_STATE_INCLUDES_CENTRAL = '1'
    assert.ok(stateScope(PATHS, 'Uttar Pradesh').paths.includes(NBC))
  } finally {
    if (prev === undefined) delete process.env.RAG_STATE_INCLUDES_CENTRAL
    else process.env.RAG_STATE_INCLUDES_CENTRAL = prev
  }
})

test('registryStateScope: central docs dropped off, kept on', () => {
  const idx: VersionIndex = new Map([
    [NBC, { docType: 'national_code' }],
    [MASTER, { docType: 'model_regulation' }],
    [UP, { jurisdictionState: 'Uttar Pradesh', docType: 'bylaw' }],
  ] as never)
  const paths = [UP, NBC, MASTER]
  assert.deepEqual(registryStateScope(idx, paths, 'Uttar Pradesh', undefined, false), [UP])
  assert.deepEqual(registryStateScope(idx, paths, 'Uttar Pradesh', undefined, true), [UP, NBC, MASTER])
})

test('prompt text switches; off keeps the old text', () => {
  const off = stateScopeLine('Uttar Pradesh', false)
  assert.match(off, /no national code, BIS model or other state's document was searched/)
  assert.match(off, /Never add a figure or rule from the NBC/)
  const on = stateScopeLine('Uttar Pradesh', true)
  assert.match(on, /own documents .* first, then national code passages/)
  assert.match(on, /silent or refer/)
  assert.match(on, /Local bylaws apply over the NBC/)
  assert.doesNotMatch(on, /no national code, BIS model/)
  assert.match(stateVerifyScopeLine('Uttar Pradesh', false), /never the NBC/)
  assert.match(stateVerifyScopeLine('Uttar Pradesh', true), /central/)
})

test('stateLabel: central passage labelled central when on, state passage as state bylaws', () => {
  const p = (path: string) => ({ path }) as RagPassage
  const prev = process.env.RAG_STATE_INCLUDES_CENTRAL
  try {
    process.env.RAG_STATE_INCLUDES_CENTRAL = '1'
    assert.equal(stateLabel(p(NBC), 'Uttar Pradesh'), ' (central)')
    assert.equal(stateLabel(p(MASTER), 'Uttar Pradesh'), ' (central)')
    assert.equal(stateLabel(p(UP), 'Uttar Pradesh'), ' (Uttar Pradesh bylaws)')
    delete process.env.RAG_STATE_INCLUDES_CENTRAL
    assert.equal(stateLabel(p(NBC), 'Uttar Pradesh'), '')
  } finally {
    if (prev === undefined) delete process.env.RAG_STATE_INCLUDES_CENTRAL
    else process.env.RAG_STATE_INCLUDES_CENTRAL = prev
  }
})
