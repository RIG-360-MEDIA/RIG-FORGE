import { test } from 'node:test'
import assert from 'node:assert/strict'

import { attention, attentionRank, daysBetween, reminderDue, validateApproval, type ApprovalLike } from '../../lib/approvals/rules'

const d = (s: string) => new Date(`${s}T00:00:00.000Z`)
const today = d('2026-12-09')
const base: ApprovalLike = { status: 'not_started', appliedOn: null, decidedOn: null, validUntil: null, nextActionOn: null }

test('days between whole dates', () => {
  assert.equal(daysBetween(d('2026-12-09'), d('2026-12-10')), 1)
  assert.equal(daysBetween(d('2026-12-09'), d('2026-11-09')), -30)
})

test('attention: expired, query, action due, expiring, waiting, none', () => {
  assert.deepEqual(attention({ ...base, status: 'approved', decidedOn: d('2025-01-01'), validUntil: d('2026-12-01') }, today), { level: 'expired', days: 8 })
  assert.deepEqual(attention({ ...base, status: 'query_raised', appliedOn: d('2026-11-01'), nextActionOn: d('2026-12-05') }, today), { level: 'query', days: 4 })
  assert.deepEqual(attention({ ...base, status: 'preparing', nextActionOn: d('2026-12-01') }, today), { level: 'action_due', days: 8 })
  assert.deepEqual(attention({ ...base, status: 'approved', decidedOn: d('2025-01-01'), validUntil: d('2027-01-20') }, today), { level: 'expiring', days: 42 })
  assert.deepEqual(attention({ ...base, status: 'submitted', appliedOn: d('2026-10-10') }, today), { level: 'waiting', days: 60 })
  assert.deepEqual(attention({ ...base, status: 'approved', decidedOn: d('2025-01-01'), validUntil: d('2028-01-01') }, today), { level: 'none' })
  assert.deepEqual(attention({ ...base, status: 'rejected', appliedOn: d('2026-01-01'), decidedOn: d('2026-02-01'), nextActionOn: d('2026-03-01') }, today), { level: 'none' })
})

test('attention ranks the worst first', () => {
  const r = (l: string) => attentionRank({ level: l } as never)
  assert.ok(r('expired') < r('query') && r('query') < r('action_due') && r('action_due') < r('expiring') && r('expiring') < r('waiting') && r('waiting') < r('none'))
})

test('expiry reminders: one per point, the tightest point reached, never repeated', () => {
  const a = { ...base, status: 'approved' as const, decidedOn: d('2025-01-01'), validUntil: d('2027-01-08') } // 30 days ahead
  const first = reminderDue(a, today, null)
  assert.equal(first?.key, 'expiry:30:2027-01-08')
  assert.match(first!.text, /lapses in 30 days/)
  assert.equal(reminderDue(a, today, first!.key), null)
  // Next day: same point, nothing new.
  assert.equal(reminderDue(a, d('2026-12-10'), first!.key), null)
  // 7 days before: the next point.
  assert.equal(reminderDue(a, d('2027-01-01'), first!.key)?.key, 'expiry:7:2027-01-08')
  // Lapse day.
  assert.match(reminderDue(a, d('2027-01-08'), 'expiry:7:2027-01-08')!.text, /lapses today/)
  // Far ahead: nothing yet.
  assert.equal(reminderDue({ ...a, validUntil: d('2027-12-31') }, today, null), null)
  // A renewed approval (new date) reminds again.
  assert.equal(reminderDue({ ...a, validUntil: d('2027-01-09') }, today, first!.key)?.key, 'expiry:90:2027-01-09') // 31 days ahead: only the 90-day point is reached
})

test('a next step past its date is reminded once', () => {
  const a = { ...base, status: 'query_raised' as const, appliedOn: d('2026-11-01'), nextActionOn: d('2026-12-08') }
  const r = reminderDue(a, today, null)
  assert.equal(r?.key, 'action:2026-12-08')
  assert.equal(reminderDue(a, today, r!.key), null)
  assert.equal(reminderDue({ ...a, nextActionOn: d('2026-12-20') }, today, null), null)
})

test('validation: kinds, dates, and the order of dates', () => {
  assert.ok('value' in validateApproval({ kind: 'fire_noc', status: 'submitted', appliedOn: '2026-11-01', authority: 'UK Fire Services' }))
  assert.ok('error' in validateApproval({ kind: 'nope' }))
  assert.ok('error' in validateApproval({ kind: 'other' }), 'other needs a title')
  assert.ok('error' in validateApproval({ kind: 'fire_noc', status: 'submitted' }), 'submitted needs an applied date')
  assert.ok('error' in validateApproval({ kind: 'fire_noc', status: 'approved', appliedOn: '2026-11-01' }), 'approved needs a decision date')
  assert.ok('error' in validateApproval({ kind: 'fire_noc', status: 'approved', appliedOn: '2026-11-01', decidedOn: '2026-10-01' }))
  assert.ok('error' in validateApproval({ kind: 'fire_noc', status: 'approved', appliedOn: '2026-11-01', decidedOn: '2026-11-20', validUntil: '2026-11-19' }))
  assert.ok('error' in validateApproval({ kind: 'fire_noc', status: 'submitted', appliedOn: '2026-11-01', validUntil: '2027-11-01' }), 'valid until only when approved')
  assert.ok('error' in validateApproval({ kind: 'fire_noc', appliedOn: '2026-02-30' }), 'not a real date')
  const ok = validateApproval({ kind: 'building_sanction', status: 'approved', appliedOn: '2026-01-10', decidedOn: '2026-03-01', validUntil: '2031-03-01', referenceNo: ' MDDA/123 ' })
  assert.ok('value' in ok && ok.value.referenceNo === 'MDDA/123')
})

test('approvals are an architecture-practice feature, closed to other companies', async () => {
  const { featureForApiPath, orgHasFeature } = await import('../../lib/org-features')
  assert.equal(featureForApiPath('/api/projects/p1/approvals', 'GET'), 'approvals')
  assert.equal(featureForApiPath('/api/projects/p1/approvals/a1', 'PUT'), 'approvals')
  assert.equal(orgHasFeature('trijya', 'approvals'), true)
  assert.equal(orgHasFeature('rig360', 'approvals'), false)
})

test('history records only what changed', async () => {
  const { changeOf } = await import('../../lib/approvals/store')
  const v = { kind: 'fire_noc', title: null, authority: 'UK Fire', referenceNo: null, status: 'submitted', appliedOn: d('2026-11-01'), decidedOn: null, validUntil: null, nextActionOn: null, note: null } as const
  assert.deepEqual(changeOf({ ...v, status: 'preparing', appliedOn: null }, v as never), { status: ['preparing', 'submitted'], appliedOn: [null, '2026-11-01'] })
  assert.deepEqual(changeOf({ ...v }, v as never), {})
})
