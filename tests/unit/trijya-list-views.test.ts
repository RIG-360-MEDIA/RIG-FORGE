// Three small Trijya requests (Vinay Singh, 10 and 14 Dec 2026):
//  1. "category for task list": a category made in any project should be offered
//     in Quick add on every project, not only the fixed suggestions.
//  2. "settings for projects section": the Projects page should keep the chosen
//     status, priority and sort until the user changes them.
//  3. "sorting of tasks": tasks should be sortable like projects are.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { quickAddChoices } from '../../lib/category-quick-add'
import { cleanViewPrefs, viewPrefsKey } from '../../lib/view-prefs'
import { TASK_SORT_KEYS, isTaskSortKey, sortTasks, type SortableTask } from '../../lib/task-sort'

// ─── 1. Category quick add ───────────────────────────────────────────────────

const cats = [
  { id: 'c1', name: 'Architecture' },
  { id: 'c2', name: 'Follow Ups' },
  { id: 'c3', name: 'Electrical' },
]
const SUGGESTED = ['Civil', 'Electrical', 'Plumbing']

test('quick add offers the company categories this project is not showing yet', () => {
  const r = quickAddChoices(cats, ['c1'], SUGGESTED)
  assert.deepEqual(r.existing.map((c) => c.name), ['Follow Ups', 'Electrical'])
})

test('quick add suggestions skip names the company already has, in any letter case', () => {
  const r = quickAddChoices([{ id: 'x', name: ' electrical ' }], [], SUGGESTED)
  assert.deepEqual(r.suggested, ['Civil', 'Plumbing'])
})

test('a category already shown in this project is not offered again', () => {
  const r = quickAddChoices(cats, ['c1', 'c2', 'c3'], SUGGESTED)
  assert.deepEqual(r.existing, [])
  assert.deepEqual(r.suggested, ['Civil', 'Plumbing'])
})

test('with no company categories, only the suggestions show', () => {
  const r = quickAddChoices([], [], SUGGESTED)
  assert.deepEqual(r.existing, [])
  assert.deepEqual(r.suggested, SUGGESTED)
})

// ─── 2. Remembered view settings ─────────────────────────────────────────────

const PROJECT_VIEW = {
  status: ['', 'ACTIVE', 'ON_HOLD', 'COMPLETED'],
  priority: ['', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
  sort: ['recent', 'client', 'name', 'deadline'],
} as const

test('saved settings come back as saved', () => {
  const raw = JSON.stringify({ status: 'ACTIVE', priority: '', sort: 'name' })
  assert.deepEqual(cleanViewPrefs(raw, PROJECT_VIEW), { status: 'ACTIVE', priority: '', sort: 'name' })
})

test('unknown or tampered values are dropped, the rest kept', () => {
  const raw = JSON.stringify({ status: 'ARCHIVED', priority: 'HIGH', sort: 'createdAt; DROP', extra: 'x' })
  assert.deepEqual(cleanViewPrefs(raw, PROJECT_VIEW), { priority: 'HIGH' })
})

test('broken storage gives no settings instead of failing', () => {
  for (const raw of [null, '', 'not json', '[]', '"ACTIVE"', '42', 'null']) {
    assert.deepEqual(cleanViewPrefs(raw, PROJECT_VIEW), {}, String(raw))
  }
})

test('settings are kept per person', () => {
  assert.notEqual(viewPrefsKey('projects', 'u1'), viewPrefsKey('projects', 'u2'))
  assert.notEqual(viewPrefsKey('projects', 'u1'), viewPrefsKey('tasks', 'u1'))
})

// ─── 3. Task sorting ─────────────────────────────────────────────────────────

const t = (id: string, over: Partial<SortableTask> = {}): SortableTask => ({
  id, title: id, priority: 'MEDIUM', assigneeName: null, startDate: null, dueDate: null,
  createdAt: new Date('2026-12-01T00:00:00Z'), ...over,
})
const ids = (list: SortableTask[]) => list.map((x) => x.id)

const tasks = [
  t('b', { title: 'Site visit 10', priority: 'LOW', assigneeName: 'Vinay', dueDate: new Date('2026-12-20'), createdAt: new Date('2026-12-02') }),
  t('a', { title: 'site visit 2', priority: 'CRITICAL', assigneeName: null, dueDate: null, createdAt: new Date('2026-12-03') }),
  t('c', { title: 'Approvals', priority: 'HIGH', assigneeName: 'Divyanjali', dueDate: new Date('2026-12-18'), startDate: new Date('2026-12-10'), createdAt: new Date('2026-12-01') }),
]

test('name sorts A-Z ignoring case, with numbers in number order', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'name')), ['c', 'a', 'b'])
})

test('due date sorts soonest first, no date last', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'due')), ['c', 'b', 'a'])
})

test('priority sorts critical first', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'priority')), ['a', 'c', 'b'])
})

test('person sorts A-Z, unassigned last', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'assignee')), ['c', 'b', 'a'])
})

test('start date sorts earliest first, no date last', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'start'))[0], 'c')
})

test('newest first and plan order are opposite ways round', () => {
  assert.deepEqual(ids(sortTasks(tasks, 'newest')), ['a', 'b', 'c'])
  assert.deepEqual(ids(sortTasks(tasks, 'plan')), ['c', 'b', 'a'])
})

test('sorting never changes the list it was given', () => {
  const before = ids(tasks)
  sortTasks(tasks, 'name')
  assert.deepEqual(ids(tasks), before)
})

test('only known sort keys are accepted', () => {
  for (const k of TASK_SORT_KEYS) assert.equal(isTaskSortKey(k), true)
  for (const k of ['', 'title', 'DROP', null, 3]) assert.equal(isTaskSortKey(k), false)
})
