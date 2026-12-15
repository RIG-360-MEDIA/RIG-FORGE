// Plan ST5.05.01: slot model and state store (fill, replace with echo, persist, state switch).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyTurn, emptyState, parseTurn, readState } from '../../../lib/assistant/clarify-v2/slots'

const S = 'scope-a'

test('ST5.05.01: one turn can fill several slots (P2)', () => {
  const { state, changes } = applyTurn(emptyState(S), 'residential, 200 sq m, in Dehradun on a 9 m road')
  assert.equal(state.slots.use?.value, 'residential')
  assert.equal(state.slots.plot_area?.value, 200)
  assert.equal(state.slots.state?.value, 'Uttarakhand')
  assert.equal(state.slots.city?.value, 'Dehradun')
  assert.equal(state.slots.road_width?.value, 9)
  assert.equal(state.slots.use?.source, 'user')
  assert.equal(state.turn, 1)
  assert.ok(changes.length >= 4)
})

test('ST5.05.01: Hindi and romanised turns fill slots (P5, P6)', () => {
  assert.equal(parseTurn('300 वर्ग मीटर आवासीय, लखनऊ').plot_area, 300)
  assert.equal(parseTurn('300 वर्ग मीटर आवासीय, लखनऊ').state, 'Uttar Pradesh')
  assert.equal(parseTurn('ddun me 200 gaj ka plot').state, 'Uttarakhand')
  assert.equal(parseTurn('pahadi area hai').terrain, 'hills')
  assert.equal(parseTurn('मैदानी क्षेत्र').terrain, 'plains')
  assert.equal(parseTurn('as per the 2011 bylaws').edition_date, '2011')
})

test('ST5.05.01: a new value replaces the old one and the change is echoed once (P1)', () => {
  const a = applyTurn(emptyState(S), 'commercial plot on a 9 m road in Lucknow')
  const b = applyTurn(a.state, 'actually the road is 12 m')
  assert.equal(b.state.slots.road_width?.value, 12)
  assert.equal(b.echo, 'Using road width 12 m instead of 9 m.')
  const c = applyTurn(b.state, 'what about parking?')
  assert.equal(c.echo, '', 'echoed once, not on every later turn')
  assert.equal(c.state.slots.road_width?.value, 12)
})

test('ST5.05.01: the dropdown state is a user-given slot', () => {
  const { state } = applyTurn(emptyState(S), 'FAR for 200 sq m residential', { dropdownState: 'Uttarakhand' })
  assert.equal(state.slots.state?.value, 'Uttarakhand')
  assert.equal(state.slots.state?.source, 'dropdown')
})

test('ST5.05.04 P4: switching state clears only the slots tied to the old state', () => {
  const a = applyTurn(emptyState(S), 'residential 200 sq m in Dehradun, hills, 2011 bylaws')
  assert.equal(a.state.slots.terrain?.value, 'hills')
  const b = applyTurn(a.state, 'and in Lucknow?')
  assert.equal(b.state.slots.state?.value, 'Uttar Pradesh')
  assert.equal(b.state.slots.city?.value, 'Lucknow')
  assert.equal(b.state.slots.terrain, undefined)
  assert.equal(b.state.slots.edition_date, undefined)
  assert.equal(b.state.slots.use?.value, 'residential', 'nothing else is cleared or re-asked')
  assert.equal(b.state.slots.plot_area?.value, 200)
})

test('ST5.05.01: the state is a new object (inputs are not mutated)', () => {
  const s0 = emptyState(S)
  const a = applyTurn(s0, 'residential 200 sq m')
  assert.deepEqual(s0.slots, {})
  assert.notEqual(a.state, s0)
})

test('ST5.05.01: malformed stored state is dropped, never trusted', () => {
  assert.equal(readState(null, S), null)
  assert.equal(readState({ v: 2, scope: S }, S), null)
  const r = readState({ v: 1, scope: S, turn: 2, version: 3, slots: { use: { value: 'hotel', source: 'user', turn: 1 }, bogus: { value: 1 }, plot_area: { value: 'x'.repeat(500), source: 'user', turn: 1 }, state: { value: 'UP', source: 'hacker', turn: 1 } }, asked: [{ slot: 'use', turn: 1 }, { slot: 'nope', turn: 1 }] }, S)
  assert.ok(r)
  assert.deepEqual(Object.keys(r!.slots), ['use'])
  assert.deepEqual(r!.asked, [{ slot: 'use', turn: 1 }])
})
