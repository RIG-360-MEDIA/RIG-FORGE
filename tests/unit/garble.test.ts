// Garbled-text detector, TS port of services/ingest/forge_ingest/garble.py
// (plan ST2.06.02). Both sides run the same cases
// (services/ingest/tests/fixtures/garble-cases.json), so the projection's
// prefix filter and the ingest assert cannot drift apart.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { garbled } from '../../lib/registry/garble'
import { contextPrefix, projectionDocs, type RegistryRowV2 } from '../../lib/registry/projection'

const cases = JSON.parse(readFileSync('services/ingest/tests/fixtures/garble-cases.json', 'utf8')) as { garbled: string[]; clean: string[] }
const GARBLED_BIS = cases.garbled[0]!

test('detector agrees with the Python cases', () => {
  assert.deepEqual(cases.garbled.filter((s) => !garbled(s)), [])
  assert.deepEqual(cases.clean.filter((s) => garbled(s)), [])
})

const row = (id: string, over: Partial<RegistryRowV2> = {}): RegistryRowV2 => ({
  id, server: 'WD', path: `/By_Laws/BIS/${id}.pdf`, fileName: `${id}.pdf`, status: 'model', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', jurisdictionState: 'Kerala', jurisdictionCity: null, docType: 'model_regulation',
  workId: null, validFrom: null, validTo: null, instrumentKind: null, copyClusterId: null, approved: {},
  ...over,
})

test('context prefix leaves out a garbled clause-path segment (S2.06: 17 BIS SP 73 copies stopped at unit 1)', () => {
  const d = projectionDocs([row('k')]).get('k')!
  assert.equal(contextPrefix(d, [GARBLED_BIS]), '')
  assert.equal(contextPrefix(d, [GARBLED_BIS, '1 > 1.1 Exits']), '[1 > 1.1 Exits]')
  assert.equal(contextPrefix(d, ['Chapter 3', GARBLED_BIS, '3.4']), '[Chapter 3 > 3.4]')
  // A real Hindi heading stays.
  assert.equal(contextPrefix(d, [cases.clean[1]!]), `[${cases.clean[1]}]`)
})

test('context prefix leaves out a garbled approved title', () => {
  const d = projectionDocs([row('t', { approved: { title: GARBLED_BIS, jurisdictionState: 'Kerala' } })]).get('t')!
  assert.equal(contextPrefix(d, ['3.4 Setbacks']), '[Kerala | 3.4 Setbacks]')
})

test('context prefix is never garbled as a whole, even when each segment is clean', () => {
  const d = projectionDocs([row('w', { approved: { jurisdictionState: 'Kerala' } })]).get('w')!
  // One repeated run per segment is clean; two in one prefix read as garbled.
  assert.ok(!garbled('कमलकमल') && garbled('कमलकमल > जलजजलज'))
  assert.equal(contextPrefix(d, ['कमलकमल', 'जलजजलज']), '[Kerala]')
})
