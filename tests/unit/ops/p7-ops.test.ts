// Plan S7.01 (drift rule ST7.01.05, weekly guards ST7.01.04) and S7.03 (weekly sample ST7.03.02,
// candidates ST7.03.03): T7-B1, T7-B3, T7-M1 (rule part), T7-S2, quota/budget guard, paired H-MON.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { evaluateDrift, validExplain, type ExplainRow } from '../../../scripts/ops/nightly/drift-rule'
import type { SeriesRow } from '../../../scripts/ops/nightly/series'
import { isoWeek, stratifiedSample, toCandidate, weeklySample, type LogRow } from '../../../scripts/ops/review/sample'
import { budgetGuard, hmonCompare, hmonVerdict, mcnemarOneSided } from '../../../scripts/ops/weekly/guards'

const night = (date: string, value: number, n = 450, split = 'BY-VAL'): SeriesRow => ({
  date, split, status: 'OK', collection: 'c', codeSha: 'a', codeTreeHash: 't', configHash: 'h', metric: 'M-CTX-01', value, low: null, high: null, n, excluded: 0, reason: '',
})
const hist = ['01', '02', '03', '04', '05', '06', '07'].map((d) => night(`2026-12-${d}`, 70))
const explain = (over: Partial<ExplainRow> = {}): ExplainRow => ({
  id: 'CL-101', change: 'PR #60 merge abc123: reranker swap', changedAt: '2026-12-08T10:00:00Z', filedAt: '2026-12-08T09:00:00Z',
  evidence: 'program/evidence/S1.05/2026-12-08/', splits: ['BY-VAL'], metric: 'M-CTX-01', expected: 'down', ...over,
})

test('drift: 2.0 points is no drop, 2.1 is an OPEN drop with no EXPLAIN row (T7-B3)', () => {
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 68), gateValue: null, explains: [] }).status, 'NO DROP')
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 67.9), gateValue: null, explains: [] }).status, 'OPEN')
})

test('drift: a drop vs the last gate value counts even when the median moved with it', () => {
  const low = ['01', '02', '03', '04', '05', '06', '07'].map((d) => night(`2026-12-${d}`, 66))
  const v = evaluateDrift({ history: low, today: night('2026-12-08', 66), gateValue: 70, explains: [] })
  assert.equal(v.status, 'OPEN')
  assert.equal(v.vsGate, -4)
})

test('drift: splits with n < 100 are reported, not alerted', () => {
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 60, 99), gateValue: null, explains: [] }).status, 'REPORT ONLY')
})

test('drift: EXPLAINED only by a timely row with evidence between the two nights', () => {
  const ok = evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [explain()] })
  assert.equal(ok.status, 'EXPLAINED')
  assert.equal(ok.explainedBy, 'CL-101')
  const late = explain({ filedAt: '2026-12-10T10:00:01Z' })
  assert.equal(validExplain(late), false)
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [late] }).status, 'OPEN')
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [explain({ evidence: '' })] }).status, 'OPEN')
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [explain({ changedAt: '2026-12-03T10:00:00Z', filedAt: '2026-12-03T09:00:00Z' })] }).status, 'OPEN', 'a change before the previous night explains nothing')
  assert.equal(evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [explain({ splits: ['BY-DEV'] })] }).status, 'OPEN')
})

test('drift: a drop "explained" by a change expected to improve the metric is a REGRESSION', () => {
  const v = evaluateDrift({ history: hist, today: night('2026-12-08', 60), gateValue: null, explains: [explain({ expected: 'up' })] })
  assert.equal(v.status, 'REGRESSION')
})

test('budget guard: quota headroom below 1.5x expected, or the month over the cap, skips; above 80% warns', () => {
  const plan = [{ provider: 'deepseek', expectedCalls: 1000, headroomCalls: 1499, expectedCost: 2 }]
  assert.deepEqual(budgetGuard(plan, 0, 30), { run: false, status: 'SKIPPED-QUOTA', reason: 'deepseek: headroom 1499 < 1.5 x expected 1000' })
  plan[0]!.headroomCalls = 1500
  assert.equal(budgetGuard(plan, 29, 30).run, false)
  const warn = budgetGuard(plan, 23, 30)
  assert.ok(warn.run && warn.warn)
  const fine = budgetGuard(plan, 1, 30)
  assert.ok(fine.run && !fine.warn)
})

test('paired H-MON: exact one-sided McNemar on known b and c', () => {
  assert.equal(mcnemarOneSided(0, 0), 1)
  assert.ok(Math.abs(mcnemarOneSided(10, 0) - 1 / 1024) < 1e-12)
  assert.ok(Math.abs(mcnemarOneSided(5, 5) - 0.623046875) < 1e-9)
  const items = Array.from({ length: 80 }, (_, i) => ({ id: `m${i}`, production: i >= 12, offProduction: true }))
  const r = hmonCompare(items)
  assert.deepEqual([r.both, r.offProductionOnly, r.productionOnly, r.neither], [68, 12, 0, 0])
  assert.ok(r.signal)
  assert.equal(hmonVerdict(r, null), 'SIGNAL', 'one run never blocks')
  assert.equal(hmonVerdict(r, r), 'BLOCK')
  assert.equal(hmonVerdict(r, hmonCompare(items.map((x) => ({ ...x, production: true })))), 'NOT CONFIRMED')
  assert.equal(hmonVerdict(hmonCompare(items.map((x) => ({ ...x, production: true }))), null), 'CLEAN')
})

const log = (id: string, route: string, q: string, userId = 'u1'): LogRow => ({ id, route, question: q, userId, createdAt: '2026-12-14T10:00:00Z' })

test('weekly sample: all down-votes, <= 20 sampled, <= 5 up-votes, eval excluded, seeded by ISO week', () => {
  const logs = [
    ...Array.from({ length: 30 }, (_, i) => log(`b${i}`, 'bylaws-answer', `FAR question ${i}`)),
    ...Array.from({ length: 10 }, (_, i) => log(`c${i}`, 'assistant-chat', `सेटबैक प्रश्न ${i}`)),
    log('e1', 'bylaws-answer', 'eval probe', 'eval-account'),
  ]
  const feedback = [
    { id: 'f1', queryLogId: 'b1', rating: 'down', userId: 'u1' },
    { id: 'f2', queryLogId: 'e1', rating: 'down', userId: 'eval-account' },
    ...Array.from({ length: 7 }, (_, i) => ({ id: `u${i}`, queryLogId: `b${10 + i}`, rating: 'up', userId: 'u1' })),
  ]
  const s = weeklySample({ logs, feedback, evalUserIds: ['eval-account'], week: '2026-W51' })
  assert.deepEqual(s.downVoted.map((x) => x.id), ['b1'])
  assert.equal(s.sampled.length, 20)
  assert.equal(s.upVoted.length, 5)
  const all = [...s.downVoted, ...s.sampled, ...s.upVoted].map((x) => x.id)
  assert.ok(!all.includes('e1'), 'eval rows never sampled')
  assert.equal(new Set(all).size, all.length)
  assert.deepEqual(weeklySample({ logs, feedback, evalUserIds: ['eval-account'], week: '2026-W51' }), s, 'same week, same sample')
  assert.notDeepEqual(weeklySample({ logs, feedback, evalUserIds: ['eval-account'], week: '2026-W52' }).sampled, s.sampled)
  const chat = s.sampled.filter((x) => x.route.includes('chat')).length
  assert.ok(chat >= 4 && chat <= 6, `stratified: about a quarter chat/Hindi (got ${chat})`)
})

test('weekly sample: fewer than 20 real answers -> all of them (T7-B1)', () => {
  const logs = Array.from({ length: 7 }, (_, i) => log(`b${i}`, 'bylaws-answer', `q${i}`))
  assert.equal(stratifiedSample(logs, 20, 1).length, 7)
  assert.equal(weeklySample({ logs: [], feedback: [], evalUserIds: [], week: '2026-W51' }).sampled.length, 0)
})

test('ISO week numbers', () => {
  assert.equal(isoWeek(new Date('2026-12-15T12:00:00Z')), '2026-W51')
  assert.equal(isoWeek(new Date('2027-01-01T12:00:00Z')), '2026-W53')
})

test('gold candidate: question only, identity numbers masked, eval rows refused (T7-S2)', () => {
  const c = toCandidate({ ...log('q1', 'bylaws-answer', 'My PAN ABCPD1234E, FAR for 200 sq m plot?'), state: 'Uttarakhand', area: null })
  assert.ok(!c.question.includes('ABCPD1234E'))
  assert.equal(c.masked.pan, 1)
  assert.deepEqual(c.slots, { state: 'Uttarakhand', area: null })
  assert.equal(c.nas, false)
  assert.equal(toCandidate(log('q2', 'nas-answer', 'where is the drawing?')).nas, true)
  assert.throws(() => toCandidate({ ...log('q3', 'bylaws-answer', 'x'), isEval: true }), /eval row/)
})
