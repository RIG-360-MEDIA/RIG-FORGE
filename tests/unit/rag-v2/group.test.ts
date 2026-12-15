// Plan ST1.03.02: copies count once; the representative follows the chosen / named state, status, year.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { duplicateShare, groupCandidates, statusRank, textHashOf, type Scored } from '../../../lib/rag/v2/group'
import type { UnitPayload } from '../../../lib/rag/v2/types'

const BIS = 'Parking for hospitals: one equivalent car space for every 100 sq m of floor area, in addition to ambulance parking as per Table 9 of these regulations.'
const STATES = ['Andhra Pradesh', 'Assam', 'Bihar', 'Goa', 'Gujarat', 'Haryana', 'Jammu and Kashmir', 'Kerala', 'Punjab', 'Uttarakhand', 'Uttar Pradesh', 'Odisha']

function p(id: string, text: string, extra: Partial<UnitPayload> = {}): Scored {
  const payload: UnitPayload = { organizationId: 'o', server: 's', path: `/b/${id}.pdf`, fileName: `${id}.pdf`, chunkIndex: 0, text, docId: id, ...extra }
  return { candidate: { pointId: id, payload }, fused: 1, passes: ['unscoped'] }
}

test('textHash matches the builder (services/rag-core collection_build.text_hash)', () => {
  assert.equal(textHashOf('Setback  Front 3 m'), 'f5b35fdd80a626271cbf6763900ca8cb6e3d359e4cb0bba01a25e140205d313f')
  assert.equal(textHashOf('ＦＡＲ 1.5'), textHashOf('far 1.5'))
})

test('36 BIS copies become one unit carrying 36 document ids', () => {
  const copies = Array.from({ length: 36 }, (_, i) => p(`bis${i}`, BIS, { jurisdictionState: STATES[i % STATES.length], docType: 'model_regulation', status: 'model' }))
  const other = p('nbc', 'NBC 9.5.2: slaughter houses shall not be within 10 km of an aerodrome reference point.', { docType: 'national_code' })
  const units = groupCandidates([...copies.slice(0, 20), other, ...copies.slice(20)], {})
  assert.equal(units.length, 2)
  assert.equal(units[0]!.docIds.length, 36)
  assert.equal(units[1]!.payload.docId, 'nbc')
  assert.equal(duplicateShare(units), 0)
})

test('the question naming Jammu and Kashmir picks the J&K copy; the chosen state wins over a named one', () => {
  const copies = STATES.map((s, i) => p(`bis${i}`, BIS, { jurisdictionState: s, docType: 'model_regulation' }))
  assert.equal(groupCandidates(copies, { namedStates: ['Jammu and Kashmir'] })[0]!.payload.jurisdictionState, 'Jammu and Kashmir')
  assert.equal(groupCandidates(copies, { chosenState: 'Goa', namedStates: ['Jammu and Kashmir'] })[0]!.payload.jurisdictionState, 'Goa')
})

test('without a state: in force over unknown over model, then the newer year', () => {
  const units = groupCandidates([
    p('model', BIS, { status: 'unknown', docType: 'model_regulation' }),
    p('old', BIS, { status: 'notified', year: 2016 }),
    p('new', BIS, { status: 'notified', year: 2022 }),
    p('sup', BIS, { status: 'superseded', year: 2024 }),
  ], {})
  assert.equal(units[0]!.payload.docId, 'new')
  assert.ok(statusRank({ status: 'superseded' } as UnitPayload) < statusRank({ status: 'unknown', fileName: 'x.pdf' } as UnitPayload))
})

test('near-copies a hash misses (cut a few words apart) join the group; a changed figure does not', () => {
  const rows = 'Table 7 setbacks for residential plots in the plains. Plot area 200 to 500 sq m: front setback 3 m, rear setback 6 m, side setback 1.5 m; plots above 500 sq m follow the next table'
  const cut = rows.split(' ').slice(1).join(' ')
  const changed = rows.replace('rear setback 6 m', 'rear setback 4 m')
  const units = groupCandidates([p('a', rows), p('b', cut), p('c', changed)], {})
  assert.equal(units.length, 2)
  assert.deepEqual(units[0]!.docIds.sort(), ['a', 'b'])
})

test('a group keeps the best member\'s rank and the union of passes', () => {
  const a = { ...p('a', BIS), fused: 0.9, passes: ['scoped' as const] }
  const b = { ...p('b', BIS), fused: 0.5, passes: ['unscoped' as const] }
  const units = groupCandidates([a, b], {})
  assert.equal(units[0]!.scores.fused, 0.9)
  assert.deepEqual(units[0]!.passes.sort(), ['scoped', 'unscoped'])
})
