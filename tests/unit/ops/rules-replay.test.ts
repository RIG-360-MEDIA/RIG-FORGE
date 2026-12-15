// Plan ST0.11.04 TEST (tests/ops/rules-replay.test.ts; TH-31 "8 of 8 tests"), ST7.02.08:
// deterministic outputs only, approval rows explain changes, JUDGE-3 fixes 1 and 2, RT4-02.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { assertNoWriteGrant } from '../../../scripts/ops/lib/readonly-db'
import { assertRuleProbeInput, parseRange, replayRules, type RuleItem, type StateRuleRow } from '../../../scripts/ops/rules/replay'

const row = (id: string, value: number, extra: Partial<StateRuleRow> = {}): StateRuleRow => ({
  id, state: 'Uttarakhand', documentId: 'd1', documentName: 'UK bylaws 2016.pdf', parameter: 'far', useType: 'residential', terrain: null,
  plotArea: { lower: 100, upper: 300, lowerInclusive: true, upperInclusive: false }, roadWidth: null, value, valueText: null,
  unitSi: 'ratio', page: 12, originalText: `FAR ${value}`, effectiveFrom: null, effectiveTo: null, ...extra,
})
const item = (id: string, area: number, gold: string, source = 'BY-VAL'): RuleItem => ({
  id, source, state: 'Uttarakhand', query: { parameter: 'far', useType: 'residential', plotAreaSqm: area, date: '2026-12-16' }, gold: { value: gold, unit: 'ratio' },
})
const items = [item('v1', 150, '1.75'), item('v2', 200, '1.75'), item('v3', 250, '1.75')]
const T0 = '2026-12-15T00:00:00.000Z'
const NOW = '2026-12-16T00:00:00.000Z'

function baseline() {
  const r = replayRules({ rows: [row('r1', 1.75)], items, last: null, approvals: [], changedRuleIds: [], now: T0 })
  return { at: T0, outcomes: r.outcomes }
}

test('no change -> empty change list, data-content clean', () => {
  const r = replayRules({ rows: [row('r1', 1.75)], items, last: baseline(), approvals: [], changedRuleIds: [], now: NOW })
  assert.deepEqual(r.changes, [])
  assert.equal(r.dataContent, true)
  assert.equal(r.outcomes.v1!.verdict, 'correct')
})

test('approved rule changed WITH a linked reviewed approval row -> listed as explained, no alert', () => {
  const rows = [row('r1', 1.75, { plotArea: { lower: 100, upper: 200, lowerInclusive: true, upperInclusive: false } }), row('r2', 1.75, { plotArea: { lower: 200, upper: 300, lowerInclusive: true, upperInclusive: false } })]
  const r = replayRules({ rows, items, last: baseline(), approvals: [{ ruleId: 'r2', reviewer: 'architect', at: '2026-12-15T10:00:00.000Z' }], changedRuleIds: ['r2'], now: NOW })
  assert.equal(r.changes.length, 2)
  assert.equal(r.unexplained.length, 0)
  assert.ok(r.changes.every((c) => c.explainedBy?.ruleId === 'r2'))
  assert.equal(r.perRule[0]!.exercising, 2)
  assert.equal(r.dataContent, false, 'only 2 exercising items: not measured')
})

test('a rule value changed with no approval row -> unexplained (AL-28) and data-content false', () => {
  const r = replayRules({ rows: [row('r1', 2.0)], items, last: baseline(), approvals: [], changedRuleIds: [], now: NOW })
  assert.equal(r.unexplained.length, 3)
  assert.equal(r.dataContent, false)
  // An approval row without a reviewer, or dated before the last run, explains nothing.
  const r2 = replayRules({ rows: [row('r1', 2.0)], items, last: baseline(), approvals: [{ ruleId: 'r1', reviewer: null, at: '2026-12-15T10:00:00.000Z' }, { ruleId: 'r1', reviewer: 'x', at: '2026-12-14T10:00:00.000Z' }], changedRuleIds: [], now: NOW })
  assert.equal(r2.unexplained.length, 3)
})

test('a newly approved rule with 0 or 2 exercising items is "not measured" (JUDGE-3 fix 1)', () => {
  const rows = [row('r1', 1.75), row('r9', 3, { useType: 'industrial' })]
  const zero = replayRules({ rows, items, last: baseline(), approvals: [{ ruleId: 'r9', reviewer: 'a', at: NOW }], changedRuleIds: ['r9'], now: NOW })
  assert.equal(zero.perRule[0]!.exercising, 0)
  assert.equal(zero.perRule[0]!.measured, false)
  assert.equal(zero.coverage, 0)
  assert.equal(zero.dataContent, false)
  const ind = [item('i1', 150, '3'), item('i2', 200, '3')].map((i) => ({ ...i, query: { ...i.query, useType: 'industrial' } }))
  const two = replayRules({ rows, items: [...items, ...ind], last: baseline(), approvals: [{ ruleId: 'r9', reviewer: 'a', at: NOW }], changedRuleIds: ['r9'], now: NOW })
  assert.equal(two.perRule[0]!.exercising, 2)
  assert.equal(two.dataContent, false)
  const three = replayRules({ rows, items: [...items, ...ind, { ...ind[0]!, id: 'i3', query: { ...ind[0]!.query, plotAreaSqm: 250 } }], last: baseline(), approvals: [{ ruleId: 'r9', reviewer: 'a', at: NOW }], changedRuleIds: ['r9'], now: NOW })
  assert.equal(three.perRule[0]!.measured, true)
  assert.equal(three.coverage, 1)
  assert.equal(three.dataContent, true)
})

test('an explained change that turns correct into not correct still fails data-content (JUDGE-3 fix 2)', () => {
  const r = replayRules({ rows: [row('r1', 2.0)], items, last: baseline(), approvals: [{ ruleId: 'r1', reviewer: 'architect', at: '2026-12-15T12:00:00.000Z' }], changedRuleIds: ['r1'], now: NOW })
  assert.equal(r.unexplained.length, 0)
  assert.deepEqual(r.correctToNotCorrect.sort(), ['v1', 'v2', 'v3'])
  assert.equal(r.dataContent, false)
})

test('a planted wrong approved rule, probed from its source page, fails the class (RT4-02)', () => {
  // Probes written from the page say 2.25 for commercial; the approved row says 2.5.
  const rows = [row('r1', 1.75), row('rc', 2.5, { useType: 'commercial' })]
  const probes = [150, 200, 250].map((a, i) => ({ ...item(`p${i}`, a, '2.25', 'RULE-PROBE'), query: { parameter: 'far' as const, useType: 'commercial', plotAreaSqm: a, date: '2026-12-16' } }))
  const r = replayRules({ rows, items: [...items, ...probes], last: null, approvals: [{ ruleId: 'rc', reviewer: 'a', at: NOW }], changedRuleIds: ['rc'], now: NOW })
  assert.equal(r.perRule[0]!.exercising, 3)
  assert.equal(r.perRule[0]!.notCorrect, 3)
  assert.equal(r.dataContent, false)
})

test('the rule-probe writer receives no rule-row field (input schema check)', () => {
  const ok = { documentId: 'd1', documentName: 'UK.pdf', page: 12, pageText: 'Table 3 ...', parameter: 'far', state: 'Uttarakhand' }
  assert.deepEqual(assertRuleProbeInput(ok), ok)
  for (const leak of ['value', 'valueText', 'unitSi', 'originalText', 'id', 'plotArea']) {
    assert.throws(() => assertRuleProbeInput({ ...ok, [leak]: 'x' }), /not allowed/, leak)
  }
  assert.throws(() => assertRuleProbeInput({ ...ok, pageText: '' }), /required/)
})

test('two replays of the same data give identical outputs (deterministic fields only)', () => {
  const a = replayRules({ rows: [row('r1', 1.75)], items, last: baseline(), approvals: [], changedRuleIds: [], now: NOW })
  const b = replayRules({ rows: [row('r1', 1.75)], items, last: baseline(), approvals: [], changedRuleIds: [], now: NOW })
  assert.deepEqual(a, b)
  assert.equal(a.rulesDataHash, replayRules({ rows: [row('r1', 1.75)], items: [], last: null, approvals: [], changedRuleIds: [], now: T0 }).rulesDataHash)
  assert.notEqual(a.rulesDataHash, replayRules({ rows: [row('r1', 1.8)], items: [], last: null, approvals: [], changedRuleIds: [], now: T0 }).rulesDataHash)
})

test('the replay role must hold no write grant', () => {
  assert.doesNotThrow(() => assertNoWriteGrant(0))
  assert.throws(() => assertNoWriteGrant(3), /can write/)
  assert.throws(() => assertNoWriteGrant(Number.NaN), /unreadable/)
})

test('numrange text parses to bands; empty matches no plot', () => {
  assert.deepEqual(parseRange('[100,300)'), { lower: 100, upper: 300, lowerInclusive: true, upperInclusive: false })
  assert.deepEqual(parseRange('(,50]'), { lower: null, upper: 50, lowerInclusive: false, upperInclusive: true })
  assert.equal(parseRange(null), null)
  assert.deepEqual(parseRange('empty'), { lower: 0, upper: 0, lowerInclusive: false, upperInclusive: false })
})
