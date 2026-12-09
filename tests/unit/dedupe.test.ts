// RC9 (9 Dec 2026): 36 copies of the BIS model regulations must not fill the search's candidates.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dedupePassages, passageFingerprint } from '../../lib/rag/dedupe'

const BODY = 'integrated parking management plans to reduce the parking requirements. The implementation of shared parking shall be as per the norms prescribed by the Authority for all buildings in the planning area'

test('copies cut a few characters apart share a fingerprint; other clauses do not', () => {
  assert.equal(passageFingerprint(BODY), passageFingerprint(BODY.slice(2) + ' area'))
  assert.equal(passageFingerprint(BODY), passageFingerprint(`  ${BODY.replace(/ /g, '  ')}`))
  assert.notEqual(passageFingerprint(BODY), passageFingerprint(BODY.replace('reduce', 'increase')))
  assert.notEqual(passageFingerprint('FAR 1.75 for plots up to 150 sq m in plains areas of the state'), passageFingerprint('FAR 2.25 for plots up to 150 sq m in plains areas of the state'))
})

test('dedupePassages keeps the first copy and the order', () => {
  const hits = [{ id: 1, text: BODY }, { id: 2, text: BODY.slice(2) }, { id: 3, text: 'Slaughter house shall not be permitted within a radius of 10 km from aerodrome reference point under 9.5.2' }, { id: 4, text: BODY }]
  assert.deepEqual(dedupePassages(hits).map((h) => h.id), [1, 3])
  assert.deepEqual(dedupePassages(hits, 1).map((h) => h.id), [1])
})

test('a short passage with figures is fingerprinted (no loop over its own words)', () => {
  assert.notEqual(passageFingerprint('FAR 1.75'), passageFingerprint('FAR 2.0'))
})
