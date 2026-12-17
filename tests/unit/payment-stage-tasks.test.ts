// Payment stages become 5-mark payment tasks (Trijya issue "Payment incoming
// entries", 21 Aug 2026): one task per stage, red and high priority, assigned
// to the admin who set the payments up, ticked off when the stage is paid.
// The team sees the stage name only: amounts stay in the admin-only Payments tab.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { paymentTaskTitle, planPaymentTaskSync, type StageForTask, type LinkedTask } from '../../lib/payment-tasks'

const stage = (over: Partial<StageForTask> = {}): StageForTask => ({
  id: 'ph1', name: 'Advance, with Letter of Appointment', dueDate: null, isActive: true, status: 'UNPAID', taskId: null, ...over,
})
const task = (over: Partial<LinkedTask> = {}): LinkedTask => ({
  id: 't1', title: 'Collect payment: Advance, with Letter of Appointment', status: 'TODO', dueDate: null, isActive: true, ...over,
})

test('the task title names the stage and never an amount', () => {
  assert.equal(paymentTaskTitle('Interior views'), 'Collect payment: Interior views')
  assert.doesNotMatch(paymentTaskTitle('Advance'), /\d/)
  assert.ok(paymentTaskTitle('x'.repeat(400)).length <= 200)
})

test('a stage with no task gets one: unpaid stages TODO, paid ones DONE', () => {
  const ops = planPaymentTaskSync([stage(), stage({ id: 'ph2', name: 'Layout plans', status: 'PAID' })], new Map())
  assert.deepEqual(ops.map((o) => [o.kind, o.phaseId, o.kind === 'create' ? o.status : null]), [
    ['create', 'ph1', 'TODO'],
    ['create', 'ph2', 'DONE'],
  ])
})

test('an archived stage with no task gets none', () => {
  assert.deepEqual(planPaymentTaskSync([stage({ isActive: false })], new Map()), [])
})

test('a stage paid in full ticks its task off; a reversal reopens it', () => {
  const paid = planPaymentTaskSync([stage({ taskId: 't1', status: 'PAID' })], new Map([['t1', task()]]))
  assert.deepEqual(paid, [{ kind: 'update', phaseId: 'ph1', taskId: 't1', data: { status: 'DONE' } }])
  const reopened = planPaymentTaskSync([stage({ taskId: 't1', status: 'PART_PAID' })], new Map([['t1', task({ status: 'DONE' })]]))
  assert.deepEqual(reopened, [{ kind: 'update', phaseId: 'ph1', taskId: 't1', data: { status: 'TODO' } }])
})

test('a part payment leaves a task in progress alone', () => {
  const ops = planPaymentTaskSync([stage({ taskId: 't1', status: 'PART_PAID' })], new Map([['t1', task({ status: 'IN_PROGRESS' })]]))
  assert.deepEqual(ops, [])
})

test('renaming a stage or changing its due date follows into the task', () => {
  const due = new Date('2027-01-15T00:00:00.000Z')
  const ops = planPaymentTaskSync([stage({ taskId: 't1', name: 'Advance', dueDate: due })], new Map([['t1', task()]]))
  assert.deepEqual(ops, [{ kind: 'update', phaseId: 'ph1', taskId: 't1', data: { title: 'Collect payment: Advance', dueDate: due } }])
})

test('archiving a stage archives its task; restoring brings it back', () => {
  assert.deepEqual(
    planPaymentTaskSync([stage({ taskId: 't1', isActive: false })], new Map([['t1', task()]])),
    [{ kind: 'update', phaseId: 'ph1', taskId: 't1', data: { isActive: false } }],
  )
  assert.deepEqual(
    planPaymentTaskSync([stage({ taskId: 't1' })], new Map([['t1', task({ isActive: false })]])),
    [{ kind: 'update', phaseId: 'ph1', taskId: 't1', data: { isActive: true } }],
  )
})

test('a linked task someone deleted for good is created again', () => {
  const ops = planPaymentTaskSync([stage({ taskId: 'gone' })], new Map())
  assert.equal(ops.length, 1)
  assert.equal(ops[0].kind, 'create')
})

test('nothing to do when task and stage agree', () => {
  assert.deepEqual(planPaymentTaskSync([stage({ taskId: 't1' })], new Map([['t1', task()]])), [])
})
