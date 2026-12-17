// RAG_STATE_BIS_FALLBACK=1: a state with no bylaws of its own but a BIS model
// copy under its folder (Ladakh, J&K, Lakshadweep, Puducherry, Andaman and
// Nicobar, DNH and DD) searches that copy, labelled as a model, not its law.
// Off (default): an empty scope, as before.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { stateScope, stateBisFallbackEnabled } from '../../lib/rag/regions'
import { registryStateScope, versionIndexFrom } from '../../lib/rag/versions'
import { buildAnswerMessages, buildVerifyMessages, renderPassages, type RagPassage, type RagRetrieval } from '../../lib/rag/answer'

const BIS = '/utility data/By_Laws/BIS STANDARDIZED REGULATIONS 2023'
const bis = (kind: string, state: string, abbr: string) => `${BIS}/${kind}/${state}/20240115-${abbr}-Final-Standardized-Development-and-Building-Regulations.pdf`
const LADAKH = bis('Union Territories', 'Ladakh', 'Ladakh')
const PUDU = bis('Union Territories', 'Puducherry', 'Puducherry')
const KERALA_BIS = bis('States', 'Kerala', 'Kerala')
const MANIPUR_BIS = bis('States', 'Manipur', 'Manipur')
const MASTER = `${BIS}/National Master Document/SP-732023-Standardized-Development-and-Building-Regulations-2023.pdf`
const KERALA_OWN = '/utility data/By_Laws/Kerala/KMBR 2019.pdf'
const NBC = '/utility data/By_Laws/NBCs/NBC 2016 VOL1.pdf'
const ALL = [LADAKH, PUDU, KERALA_BIS, MANIPUR_BIS, MASTER, KERALA_OWN, NBC]

afterEach(() => { delete process.env.RAG_STATE_BIS_FALLBACK })

test('flag off (default): a state with only a BIS copy has an empty scope, as before', () => {
  assert.equal(stateBisFallbackEnabled(), false)
  const s = stateScope(ALL, 'Ladakh')
  assert.deepEqual(s.paths, [])
  assert.equal(s.preferred.size, 0)
  assert.equal(s.modelOnly, undefined)
})

test('flag off: only "1" turns it on', () => {
  for (const v of ['', '0', 'true', 'yes']) { process.env.RAG_STATE_BIS_FALLBACK = v; assert.equal(stateBisFallbackEnabled(), false) }
  process.env.RAG_STATE_BIS_FALLBACK = '1'
  assert.equal(stateBisFallbackEnabled(), true)
})

test('flag on: a state with only a BIS copy gets exactly its own copy, marked as model text', () => {
  process.env.RAG_STATE_BIS_FALLBACK = '1'
  const s = stateScope(ALL, 'Ladakh')
  assert.deepEqual(s.paths, [LADAKH])
  assert.deepEqual([...s.preferred], [LADAKH])
  assert.equal(s.modelOnly, true)
  assert.deepEqual(stateScope(ALL, 'Puducherry').paths, [PUDU])
})

test('flag on: never another state\'s copy, the master or a national document', () => {
  process.env.RAG_STATE_BIS_FALLBACK = '1'
  const s = stateScope([MASTER, NBC, KERALA_BIS, KERALA_OWN, LADAKH, PUDU], 'Ladakh')
  assert.deepEqual(s.paths, [LADAKH])
})

test('flag on: a state with its own documents is unchanged (own only, no BIS copy, not marked)', () => {
  const off = stateScope(ALL, 'Kerala')
  process.env.RAG_STATE_BIS_FALLBACK = '1'
  const on = stateScope(ALL, 'Kerala')
  assert.deepEqual(on.paths, [KERALA_OWN])
  assert.deepEqual(on.paths, off.paths)
  assert.deepEqual([...on.preferred], [...off.preferred])
  assert.equal(on.modelOnly, undefined)
})

test('flag on: a state with nothing at all stays empty (never widens)', () => {
  process.env.RAG_STATE_BIS_FALLBACK = '1'
  const s = stateScope(ALL, 'Sikkim')
  assert.deepEqual(s.paths, [])
  assert.equal(s.modelOnly, undefined)
  assert.deepEqual(stateScope([NBC, MASTER], 'Ladakh').paths, [])
})

const idx = (state: string | null) => versionIndexFrom([
  { path: LADAKH, docId: 'l', fileName: 'l.pdf', jurisdictionState: state, docType: 'model_regulation' },
])

test('registryStateScope drops a model_regulation by default, keeps it only for the fallback', () => {
  const i = idx(null)
  assert.deepEqual(registryStateScope(i, [LADAKH], 'Ladakh'), [])
  assert.deepEqual(registryStateScope(i, [LADAKH], 'Ladakh', undefined, true), [LADAKH])
  // a copy the registry places in another state is still dropped
  assert.deepEqual(registryStateScope(idx('Kerala'), [LADAKH], 'Ladakh', undefined, true), [])
  assert.deepEqual(registryStateScope(idx('Ladakh'), [LADAKH], 'Ladakh', undefined, true), [LADAKH])
})

const passage = (path: string): RagPassage => ({ server: 'WD', path, fileName: path.split('/').pop()!, chunkIndex: 0, score: 0.9, text: 'Front setback 3 m.' }) as RagPassage
const retr = (over: Partial<RagRetrieval>): RagRetrieval => ({ source: 'bylaws', query: 'front setback', passages: [passage(LADAKH)], requirement: null, allMatched: true, state: 'Ladakh', ...over })

test('prompt: model fallback says BIS model offered for adoption, not Ladakh\'s own rules', () => {
  const sys = String(buildAnswerMessages(retr({ modelFallback: true }), 'front setback?', [], 'Org')[0]!.content)
  assert.match(sys, /BIS model regulations[^.]*that BIS offers Ladakh to adopt/i)
  assert.match(sys, /not Ladakh's own notified rules/i)
  assert.doesNotMatch(sys, /Every passage below is from Ladakh's own documents/)
  const v = String(buildVerifyMessages(retr({ modelFallback: true }), 'q', 'draft', 'Org').map((m) => m.content).join('\n'))
  assert.match(v, /BIS model/)
  assert.doesNotMatch(v, /Only Ladakh's own documents were searched/)
})

test('prompt: without the fallback the state wording is unchanged', () => {
  const sys = String(buildAnswerMessages(retr({}), 'front setback?', [], 'Org')[0]!.content)
  assert.match(sys, /Every passage below is from Ladakh's own documents/)
})

test('passage label: fallback marks the copy as model text, never "(Ladakh bylaws)"', () => {
  const on = renderPassages([passage(LADAKH)], 'Ladakh', undefined, true)
  assert.match(on, /BIS model regulation offered to Ladakh/)
  assert.doesNotMatch(on, /Ladakh bylaws\)/)
  assert.equal(renderPassages([passage(LADAKH)], 'Ladakh'), renderPassages([passage(LADAKH)], 'Ladakh', undefined, false))
})
