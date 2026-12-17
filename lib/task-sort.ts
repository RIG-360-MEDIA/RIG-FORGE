// Sorting for a project's Tasks and Task List tabs (Trijya issue "sorting of
// tasks", 14 Dec 2026: "similar as in projects"). Pure, so it is unit tested.
// Every order ends in the order items were added, so ties never jump about.

export const TASK_SORT_KEYS = ['plan', 'due', 'start', 'name', 'priority', 'assignee', 'newest'] as const
export type TaskSortKey = typeof TASK_SORT_KEYS[number]

export const TASK_SORT_LABELS: Record<TaskSortKey, string> = {
  plan: 'Plan order',
  due: 'Due date',
  start: 'Start date',
  name: 'Name A-Z',
  priority: 'Priority',
  assignee: 'Person A-Z',
  newest: 'Newest first',
}

export interface SortableTask {
  id: string
  title: string
  priority: string
  assigneeName: string | null
  startDate: Date | string | null
  dueDate: Date | string | null
  createdAt: Date | string
}

export function isTaskSortKey(v: unknown): v is TaskSortKey {
  return typeof v === 'string' && (TASK_SORT_KEYS as readonly string[]).includes(v)
}

const PRIORITY_RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const time = (d: Date | string | null): number => (d ? new Date(d).getTime() : Infinity)
const added = (a: SortableTask, b: SortableTask): number => time(a.createdAt) - time(b.createdAt)
const byDate = (field: 'dueDate' | 'startDate') => (a: SortableTask, b: SortableTask): number => {
  const da = time(a[field]); const db = time(b[field])
  if (da === db) return 0
  return da < db ? -1 : 1 // Infinity (no date) last, without NaN from Infinity - Infinity
}

const COMPARE: Record<TaskSortKey, (a: SortableTask, b: SortableTask) => number> = {
  plan: added,
  due: (a, b) => byDate('dueDate')(a, b) || added(a, b),
  start: (a, b) => byDate('startDate')(a, b) || byDate('dueDate')(a, b) || added(a, b),
  name: (a, b) => collator.compare(a.title.trim(), b.title.trim()) || added(a, b),
  priority: (a, b) => ((PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)) || byDate('dueDate')(a, b) || added(a, b),
  assignee: (a, b) => {
    if (!a.assigneeName !== !b.assigneeName) return a.assigneeName ? -1 : 1 // unassigned last
    return collator.compare(a.assigneeName ?? '', b.assigneeName ?? '') || byDate('dueDate')(a, b) || added(a, b)
  },
  newest: (a, b) => -added(a, b),
}

export function taskComparator(key: TaskSortKey): (a: SortableTask, b: SortableTask) => number {
  return COMPARE[key]
}

/** A sorted copy; the list given is left as it was. */
export function sortTasks<T extends SortableTask>(tasks: readonly T[], key: TaskSortKey): T[] {
  return [...tasks].sort(COMPARE[key])
}
