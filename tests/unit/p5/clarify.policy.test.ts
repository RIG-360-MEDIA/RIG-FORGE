// Plan ST5.05.02: ask only on varying parameters, never for a given slot, options from the corpus, stop rule.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { decide, type CaseOption } from '../../../lib/assistant/clarify-v2/policy'
import { applyTurn, emptyState } from '../../../lib/assistant/clarify-v2/slots'

const cases: CaseOption[] = [
  { label: 'residential up to 150 sq m', slots: { use: 'residential', plot_area: 'upto 150' } },
  { label: 'residential 150-250 sq m', slots: { use: 'residential', plot_area: '150-250' } },
  { label: 'residential above 250 sq m', slots: { use: 'residential', plot_area: 'above 250' } },
]

test('ST5.05.02: asks about the one parameter the cases differ by, with only corpus values as options', () => {
  const s = applyTurn(emptyState('p'), 'FAR for residential in Dehradun').state
  const d = decide({ state: s, text: 'FAR for residential in Dehradun', required: ['state', 'use', 'plot_area'], cases, hindi: false })
  assert.equal(d.kind, 'ask')
  assert.equal(d.kind === 'ask' && d.slot, 'plot_area')
  assert.deepEqual(d.kind === 'ask' && d.options, ['upto 150', '150-250', 'above 250'])
  assert.match(d.kind === 'ask' ? d.text : '', /plot area/)
  assert.match(d.kind === 'ask' ? d.text : '', /show all cases/)
})

test('ST5.05.02: does not ask about a missing slot the cases do not differ by', () => {
  const same: CaseOption[] = [{ label: 'any', slots: { use: 'residential' } }, { label: 'any 2', slots: { use: 'residential', terrain: 'plains' } }]
  const s = emptyState('p')
  const d = decide({ state: s, text: 'q', required: ['use'], cases: same, hindi: false })
  assert.equal(d.kind, 'answer')
})

test('ST5.05.02: never asks for a slot the user or the dropdown gave (M-ABS-07, HARD)', () => {
  for (const given of ['in Dehradun, residential, 200 sq m', 'residential 200 sq m']) {
    const s = applyTurn(emptyState('p'), given, { dropdownState: 'Uttarakhand' }).state
    const d = decide({ state: s, text: given, required: ['state', 'use', 'plot_area'], hindi: false })
    assert.notEqual(d.kind, 'ask', given)
  }
})

test('ST5.05.02: stop rule: answers as soon as the cases collapse to one', () => {
  const s = applyTurn(emptyState('p'), 'residential in Dehradun').state
  const one = decide({ state: s, text: 'x', required: ['plot_area'], cases: [cases[1]!], hindi: false })
  assert.equal(one.kind, 'answer')
})

test('ST5.05.02: one question per turn, in the user\'s language', () => {
  const d = decide({ state: emptyState('p'), text: 'एफएआर कितना है', required: ['state', 'use', 'plot_area'], hindi: true })
  assert.equal(d.kind, 'ask')
  assert.equal(d.kind === 'ask' && d.slot, 'state', 'priority order without cases')
  assert.match(d.kind === 'ask' ? d.text : '', /राज्य/)
  assert.equal((d.kind === 'ask' ? d.text : '').split('?').length - 1, 1, 'exactly one question')
})

test('ST5.05.04 P7: "don\'t know" to a question gives the case table for that parameter', () => {
  let s = applyTurn(emptyState('p'), 'FAR residential Dehradun').state
  s = { ...s, asked: [{ slot: 'plot_area', turn: s.turn }] }
  const d = decide({ state: s, text: 'pata nahi', required: ['state', 'use', 'plot_area'], hindi: false })
  assert.deepEqual(d, { kind: 'all_cases', unresolved: ['plot_area'], reason: 'dont_know' })
})

test('ST5.05.04 P3: an off-topic reply does not make the same question come back', () => {
  let s = emptyState('p')
  s = { ...s, turn: 1, asked: [{ slot: 'state', turn: 1 }] }
  s = applyTurn(s, 'what about parking?').state
  const d = decide({ state: s, text: 'what about parking?', required: ['state', 'use'], hindi: false })
  assert.ok(d.kind !== 'ask' || d.slot !== 'state')
})
