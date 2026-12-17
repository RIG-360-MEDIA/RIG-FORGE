// Two people per task (Trijya issue "Option to add more than one member for
// task", 10 Dec 2026: "many times one person does the job and other one checks").
// Kavya chose the simple form: a second name, the Checker. The task shows in both
// people's lists, both are told, and either of them may change its status.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { canChangeTaskStatus, isOnTask, parseCheckerId, sameDoerAndChecker } from '../../lib/task-checker'

test('checkerId: absent means no change, empty or null clears it, a string sets it', () => {
  assert.equal(parseCheckerId(undefined), undefined)
  assert.equal(parseCheckerId(null), null)
  assert.equal(parseCheckerId(''), null)
  assert.equal(parseCheckerId('  '), null)
  assert.equal(parseCheckerId('user_1'), 'user_1')
})

test('checkerId: anything else is refused', () => {
  for (const bad of [42, true, {}, ['u1']]) assert.equal(parseCheckerId(bad), 'invalid', JSON.stringify(bad))
})

test('the checker cannot be the person doing the task', () => {
  assert.equal(sameDoerAndChecker('u1', 'u1'), true)
  assert.equal(sameDoerAndChecker('u1', 'u2'), false)
  assert.equal(sameDoerAndChecker(null, 'u1'), false)
  assert.equal(sameDoerAndChecker('u1', null), false)
  assert.equal(sameDoerAndChecker(null, null), false)
})

const task = { assigneeId: 'doer', checkerId: 'checker', leadId: 'lead' }

test('the doer, the checker, the project lead and admins may change status', () => {
  assert.equal(canChangeTaskStatus(task, 'doer', false), true)
  assert.equal(canChangeTaskStatus(task, 'checker', false), true)
  assert.equal(canChangeTaskStatus(task, 'lead', false), true)
  assert.equal(canChangeTaskStatus(task, 'someone', true), true)
})

test('anyone else on the project may not', () => {
  assert.equal(canChangeTaskStatus(task, 'someone', false), false)
  assert.equal(canChangeTaskStatus({ assigneeId: null, checkerId: null, leadId: null }, 'someone', false), false)
})

test('a task is on my list if I do it or check it', () => {
  assert.equal(isOnTask(task, 'doer'), true)
  assert.equal(isOnTask(task, 'checker'), true)
  assert.equal(isOnTask(task, 'lead'), false)
  assert.equal(isOnTask({ assigneeId: null, checkerId: null }, 'doer'), false)
})
