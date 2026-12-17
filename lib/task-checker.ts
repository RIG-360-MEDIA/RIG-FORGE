// The checker: a second person on a task (Trijya issue "Option to add more than
// one member for task", 10 Dec 2026: "one person does the job and other one checks").
//
// Deliberately simple, as Kavya chose: the checker is a second name on the task.
// The task shows in both people's lists, both are told when they are put on it,
// and either of them may change its status. There is no sign-off step.
// The checker follows the same rule as the assignee (project members, plus super
// admins anywhere: canBeAssigned in lib/projects.ts) and must be someone else.

/** undefined = not sent (no change), null = clear it, string = the user id, 'invalid' = refuse. */
export function parseCheckerId(raw: unknown): string | null | undefined | 'invalid' {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== 'string') return 'invalid'
  const id = raw.trim()
  return id === '' ? null : id
}

export function sameDoerAndChecker(assigneeId: string | null, checkerId: string | null): boolean {
  return !!assigneeId && assigneeId === checkerId
}

export interface TaskPeople {
  assigneeId: string | null
  checkerId: string | null
}

/** Who may move a task between To Do, In Progress and Done. */
export function canChangeTaskStatus(task: TaskPeople & { leadId: string | null }, userId: string, isAdmin: boolean): boolean {
  return isAdmin || task.leadId === userId || isOnTask(task, userId)
}

/** The task is "mine" if I do it or check it. */
export function isOnTask(task: TaskPeople, userId: string): boolean {
  return task.assigneeId === userId || task.checkerId === userId
}

/** Prisma filter for "tasks I do or check". */
export function onTaskWhere(userId: string) {
  return { OR: [{ assigneeId: userId }, { checkerId: userId }] }
}
