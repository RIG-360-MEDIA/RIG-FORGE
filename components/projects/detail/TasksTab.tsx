'use client'

import { useState, useEffect, useCallback, useId } from 'react'
import { ChevronRight, Pencil, Plus, Search, Trash2 } from 'lucide-react'

import ThreadPanel from '@/components/thread/ThreadPanel'
import Section from '@/components/projects/detail/Section'
import { DueDate, PriorityTag, formatShortDate } from '@/components/projects/ProjectBadges'
import type { TaskSummary, PaginatedResponse, ApiResponse } from '@/lib/types'

// ─── Types ────────────────────────────────────────────────────────────────────

type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'
type Priority   = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

interface Member {
  userId: string
  name: string
  avatarUrl: string | null
}

export interface TasksTabProps {
  projectId: string
  isAdmin: boolean
  isLead: boolean
  currentUserId: string
  /**
   * May this user raise a new task here? True for anyone on the project, which
   * is everyone who can open this tab, EXCEPT external client/supplier users.
   * Separate from `isAdmin`/`isLead`, which still gate editing and deleting.
   */
  canCreate: boolean
  /** Reports task totals after every change so the header progress stays live. */
  onCountsChange?: (total: number, done: number) => void
}

type FilterMode = 'all' | 'mine' | 'TODO' | 'IN_PROGRESS' | 'DONE'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Marks a task can carry. 5 means payment related — see lib/tasks.ts. */
const PAYMENT_POINTS = 5
const POINTS_LABELS: Record<number, string> = {
  1: '1 mark — small task',
  2: '2 marks — bigger task',
  5: '5 marks — payment related',
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  TODO:        'To Do',
  IN_PROGRESS: 'In Progress',
  DONE:        'Done',
}

const STATUS_DOT: Record<TaskStatus, string> = {
  TODO:        'bg-status-offline',
  IN_PROGRESS: 'bg-status-warning',
  DONE:        'bg-status-success',
}

function formatDate(date: Date | null): string {
  if (!date) return 'No due date'
  return formatShortDate(date)
}

const actionBtn =
  'inline-flex items-center justify-center h-8 w-8 max-lg:h-10 max-lg:w-10 rounded text-text-muted hover:text-text-primary hover:bg-background-secondary transition-colors duration-150'

// ─── TaskRow ──────────────────────────────────────────────────────────────────

interface TaskRowProps {
  task: TaskSummary
  projectId: string
  currentUserId: string
  canManage: boolean
  onStatusChange: (taskId: string, status: TaskStatus) => Promise<void>
  onEdit: (task: TaskSummary) => void
  onDelete: (task: TaskSummary) => void
}

function TaskRow({ task, projectId, currentUserId, canManage, onStatusChange, onEdit, onDelete }: TaskRowProps) {
  const [expanded, setExpanded] = useState(false)
  const [updating, setUpdating] = useState(false)
  const detailsId = useId()

  async function handleStatusChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value as TaskStatus
    setUpdating(true)
    await onStatusChange(task.id, next)
    setUpdating(false)
  }

  const isDone     = task.status === 'DONE'
  const isAssignee = task.assigneeId === currentUserId
  const isPayment  = task.points === PAYMENT_POINTS
  // Status can be changed by admin/lead or the task's assignee.
  const canChangeStatus = canManage || isAssignee

  return (
    <li className={`border-b border-border-default last:border-0 ${isPayment ? 'border-l-[3px] border-l-status-danger' : 'border-l-[3px] border-l-transparent'}`}>
      <div className="grid grid-cols-[1fr_auto] lg:grid-cols-[minmax(0,1fr)_9rem_11rem_7rem_9rem_auto] items-center gap-x-4 gap-y-2 px-3 sm:px-4 py-3">
        {/* Title: the toggle for the details + discussion */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={detailsId}
          className="col-span-2 lg:col-span-1 flex min-w-0 items-start gap-2 text-left rounded -mx-1 px-1 py-0.5 hover:bg-background-secondary transition-colors duration-150"
        >
          <ChevronRight
            className={`mt-0.5 h-4 w-4 shrink-0 text-text-muted transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
            aria-hidden="true"
          />
          <span className="min-w-0">
            <span className={`block text-[15px] font-medium leading-snug break-words ${isDone ? 'text-text-secondary line-through decoration-border-strong' : 'text-text-primary'}`}>
              {task.title}
            </span>
            {isPayment && (
              <span className="mt-1 inline-block rounded bg-status-danger/15 px-1.5 py-px font-mono text-[11px] uppercase tracking-wider text-text-primary">
                Payment
              </span>
            )}
          </span>
        </button>

        {/* Meta: on phones these wrap under the title */}
        <span className="text-sm text-text-secondary truncate lg:order-none">
          {task.assigneeName ?? <span className="text-text-muted">Unassigned</span>}
        </span>
        <span className="justify-self-end lg:justify-self-start">
          <DueDate date={task.dueDate as unknown as string | null} done={isDone} emptyLabel="No due date" />
        </span>
        <span className="flex items-center gap-2">
          <PriorityTag priority={task.priority} />
          {task.points != null && !isPayment && (
            <span
              title={POINTS_LABELS[task.points] ?? `${task.points} marks`}
              className="font-mono text-[11px] tabular-nums text-text-muted"
            >
              {task.points}m
            </span>
          )}
        </span>

        <span className="justify-self-end lg:justify-self-stretch">
          {canChangeStatus ? (
            <span className="relative inline-flex w-full items-center">
              <span className={`pointer-events-none absolute left-2.5 h-2 w-2 rounded-full ${STATUS_DOT[task.status as TaskStatus] ?? 'bg-status-offline'}`} aria-hidden="true" />
              <select
                value={task.status}
                onChange={handleStatusChange}
                disabled={updating}
                aria-label={`Status: ${task.title}`}
                className="w-full appearance-none rounded border border-border-default bg-surface-raised pl-6 pr-7 h-8 max-lg:h-10 text-[13px] text-text-primary focus:outline-none focus:border-accent disabled:opacity-50 cursor-pointer"
              >
                <option value="TODO">To Do</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="DONE">Done</option>
              </select>
              <span className="pointer-events-none absolute right-2.5 text-text-muted text-xs" aria-hidden="true">▾</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[13px] text-text-secondary">
              <span className={`h-2 w-2 rounded-full ${STATUS_DOT[task.status as TaskStatus] ?? 'bg-status-offline'}`} aria-hidden="true" />
              {STATUS_LABELS[task.status as TaskStatus] ?? task.status}
            </span>
          )}
        </span>

        <span className="col-span-2 lg:col-span-1 flex items-center justify-end gap-1 empty:hidden">
          {canManage && (
            <>
              <button type="button" onClick={() => onEdit(task)} className={actionBtn} title="Edit task" aria-label={`Edit task: ${task.title}`}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => onDelete(task)} className={actionBtn} title="Delete task" aria-label={`Delete task: ${task.title}`}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </span>
      </div>

      {expanded && (
        <div id={detailsId} className="mx-3 sm:mx-4 mb-4 rounded border border-border-default bg-background-secondary p-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="min-w-0 space-y-3">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Description</p>
              {task.description || task.expectedOutput ? (
                <>
                  {task.description && (
                    <p className="mt-1 text-sm leading-relaxed text-text-primary whitespace-pre-line">{task.description}</p>
                  )}
                  {task.expectedOutput && (
                    <p className="mt-2 text-sm leading-relaxed text-text-primary">
                      <span className="text-text-secondary">Expected output: </span>{task.expectedOutput}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-sm text-text-secondary">No description.</p>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
              <div><dt className="text-text-muted">Assignee</dt><dd className="text-text-primary">{task.assigneeName ?? 'Unassigned'}</dd></div>
              <div><dt className="text-text-muted">Marks</dt><dd className="text-text-primary">{task.points != null ? (POINTS_LABELS[task.points] ?? `${task.points} marks`) : '—'}</dd></div>
              <div><dt className="text-text-muted">Start</dt><dd className="text-text-primary tabular-nums">{formatDate(task.startDate)}</dd></div>
              <div><dt className="text-text-muted">Due</dt><dd className="text-text-primary tabular-nums">{formatDate(task.dueDate)}</dd></div>
            </dl>
          </div>
          <ThreadPanel threadType="task" entityId={task.id} projectId={projectId} maxHeight="320px" />
        </div>
      )}
    </li>
  )
}

// ─── TaskFormModal ────────────────────────────────────────────────────────────

interface TaskFormModalProps {
  mode: 'create' | 'edit'
  projectId: string
  members: Member[]
  task?: TaskSummary | null   // required when mode === 'edit'
  onClose: () => void
  onSaved: (task: TaskSummary) => void
}

function TaskFormModal({ mode, projectId, members, task, onClose, onSaved }: TaskFormModalProps) {
  const isEdit = mode === 'edit'
  const [title, setTitle]               = useState(task?.title ?? '')
  // One text field. Tasks used to have a separate Expected Output; an older
  // task that has one is folded into the description when edited, so nothing
  // is lost and the separate field empties out over time.
  const [description, setDescription]   = useState(() => {
    const d = task?.description?.trim() ?? ''
    const eo = task?.expectedOutput?.trim() ?? ''
    if (!eo) return d
    return d ? `${d}\n\nExpected output: ${eo}` : `Expected output: ${eo}`
  })
  const [assigneeId, setAssigneeId]     = useState(task?.assigneeId ?? '')
  const [priority, setPriority]         = useState<Priority>((task?.priority as Priority) ?? 'MEDIUM')
  const [points, setPoints]             = useState<string>(task?.points != null ? String(task.points) : '')
  const [startDate, setStartDate]       = useState(
    task?.startDate ? new Date(task.startDate).toISOString().slice(0, 10) : '',
  )
  const [dueDate, setDueDate]           = useState(
    task?.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : '',
  )
  const [status, setStatus]             = useState<TaskStatus>((task?.status as TaskStatus) ?? 'TODO')
  const [submitting, setSubmitting]     = useState(false)
  const [error, setError]               = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    // Only the title is required.
    if (!title.trim()) {
      setError('Title is required.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const url    = isEdit ? `/api/tasks/${task!.id}` : '/api/tasks'
      const method = isEdit ? 'PATCH' : 'POST'
      const payload: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim() || null,
        // Folded into the description above (see the initial value).
        expectedOutput: null,
        assigneeId: assigneeId || null,
        priority,
        points: points === '' ? null : Number(points),
        startDate: startDate || null,
        dueDate: dueDate || null,
        status,
      }
      if (startDate && dueDate && new Date(startDate) > new Date(dueDate)) {
        setError('Start date must be on or before the due date.')
        setSubmitting(false)
        return
      }
      if (!isEdit) payload.projectId = projectId

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      const json = await res.json() as ApiResponse<TaskSummary>
      if (!res.ok || json.error) {
        setError(json.error ?? `Failed to ${isEdit ? 'update' : 'create'} task.`)
        return
      }
      if (json.data) onSaved(json.data)
      onClose()
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const uid = useId()
  const fid = (name: string) => `${uid}-${name}`

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const fieldClass =
    'mt-1 w-full bg-background-primary border border-border-default rounded px-3 py-2 text-sm text-primary placeholder:text-muted focus:outline-none focus:border-accent [color-scheme:light]'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={fid('title-h')}
        className="bg-surface-raised border border-border-default rounded-card w-full max-w-lg mx-4 p-6 space-y-4 text-text-primary max-h-[90dvh] overflow-y-auto"
      >
        <h2 id={fid('title-h')} className="text-lg font-semibold text-primary">{isEdit ? 'Edit Task' : 'New Task'}</h2>

        {error && (
          <div className="text-sm text-primary bg-status-danger/10 border border-status-danger/30 rounded px-3 py-2">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor={fid('title')} className="text-xs text-muted uppercase tracking-wider">Title *</label>
            <input
              id={fid('title')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={fieldClass}
              placeholder="Task title"
              required
            />
          </div>

          <div>
            <label htmlFor={fid('description')} className="text-xs text-muted uppercase tracking-wider">Description</label>
            <textarea
              id={fid('description')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              className={`${fieldClass} resize-y`}
              placeholder="Optional: what needs to be done and what should be delivered"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={fid('assignee')} className="text-xs text-muted uppercase tracking-wider">Assignee</label>
              <select
                id={fid('assignee')}
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className={fieldClass}
              >
                <option value="" className="bg-background-primary text-primary">Unassigned</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId} className="bg-background-primary text-primary">
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={fid('priority')} className="text-xs text-muted uppercase tracking-wider">Priority</label>
              <select
                id={fid('priority')}
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className={fieldClass}
              >
                <option value="LOW" className="bg-background-primary text-primary">Low</option>
                <option value="MEDIUM" className="bg-background-primary text-primary">Medium</option>
                <option value="HIGH" className="bg-background-primary text-primary">High</option>
                <option value="CRITICAL" className="bg-background-primary text-primary">Critical</option>
              </select>
            </div>

            <div>
              <label htmlFor={fid('marks')} className="text-xs text-muted uppercase tracking-wider">Marks</label>
              <select
                id={fid('marks')}
                value={points}
                onChange={(e) => setPoints(e.target.value)}
                className={fieldClass}
              >
                <option value="" className="bg-background-primary text-primary">— None —</option>
                <option value="1" className="bg-background-primary text-primary">1 — Small task</option>
                <option value="2" className="bg-background-primary text-primary">2 — Bigger task</option>
                <option value="5" className="bg-background-primary text-primary">5 — Payment related</option>
              </select>
              {points === '5' && (
                <p className="mt-1 text-[10px] text-status-danger">
                  Payment task — will be set to at least HIGH priority
                </p>
              )}
            </div>

            <div>
              <label htmlFor={fid('start')} className="text-xs text-muted uppercase tracking-wider">Start Date</label>
              <input
                type="date"
                id={fid('start')}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={fieldClass}
              />
            </div>

            <div>
              <label htmlFor={fid('due')} className="text-xs text-muted uppercase tracking-wider">Due Date</label>
              <input
                type="date"
                id={fid('due')}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                min={startDate || undefined}
                className={fieldClass}
              />
            </div>

            <div>
              <label htmlFor={fid('status')} className="text-xs text-muted uppercase tracking-wider">Status</label>
              <select
                id={fid('status')}
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className={fieldClass}
              >
                <option value="TODO" className="bg-background-primary text-primary">To Do</option>
                <option value="IN_PROGRESS" className="bg-background-primary text-primary">In Progress</option>
                <option value="DONE" className="bg-background-primary text-primary">Done</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-muted hover:text-primary transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm bg-accent text-accent-on rounded hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {submitting
                ? (isEdit ? 'Saving…' : 'Creating…')
                : (isEdit ? 'Save Changes' : 'Create Task')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ─── TaskGroup ────────────────────────────────────────────────────────────────

interface TaskGroupProps {
  status: TaskStatus
  tasks: TaskSummary[]
  projectId: string
  currentUserId: string
  canManage: boolean
  onStatusChange: (taskId: string, status: TaskStatus) => Promise<void>
  onEdit: (task: TaskSummary) => void
  onDelete: (task: TaskSummary) => void
}

const GROUP_EMPTY: Record<TaskStatus, string> = {
  TODO:        'Nothing waiting to start.',
  IN_PROGRESS: 'Nothing in progress right now.',
  DONE:        'No finished tasks yet.',
}

function TaskGroup({ status, tasks, projectId, currentUserId, canManage, onStatusChange, onEdit, onDelete }: TaskGroupProps) {
  const overdue = tasks.filter((t) => t.status !== 'DONE' && t.dueDate && new Date(t.dueDate) < new Date()).length
  return (
    <Section
      eyebrow="Tasks"
      title={
        <span className="inline-flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
          {STATUS_LABELS[status]}
        </span>
      }
      titleId={`tasks-${status}`}
      count={tasks.length}
      action={overdue > 0 ? (
        <span className="inline-flex items-center gap-1.5 rounded border border-status-danger/40 bg-status-danger/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-text-primary">
          <span className="tabular-nums font-semibold">{overdue}</span> overdue
        </span>
      ) : undefined}
      bodyClassName=""
    >
      {tasks.length === 0 ? (
        <p className="px-4 sm:px-5 py-4 text-sm text-text-secondary">{GROUP_EMPTY[status]}</p>
      ) : (
        <>
          {/* Column labels (desktop) */}
          <div aria-hidden="true" className="hidden lg:grid grid-cols-[minmax(0,1fr)_9rem_11rem_7rem_9rem_auto] gap-x-4 px-4 pt-2 pb-1 pl-[1.1875rem] font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
            <span className="pl-6">Task</span><span>Assignee</span><span>Due</span><span>Priority</span><span>Status</span><span className={canManage ? 'w-[4.25rem]' : ''} />
          </div>
          <ul>
            {tasks.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                projectId={projectId}
                currentUserId={currentUserId}
                canManage={canManage}
                onStatusChange={onStatusChange}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
          </ul>
        </>
      )}
    </Section>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function TasksTab({ projectId, isAdmin, isLead, currentUserId, canCreate, onCountsChange }: TasksTabProps) {
  const canManage = isAdmin || isLead

  const [tasks, setTasks]               = useState<TaskSummary[]>([])
  const [members, setMembers]           = useState<Member[]>([])
  const [loading, setLoading]           = useState(true)
  const [error, setError]               = useState<string | null>(null)
  const [filter, setFilter]             = useState<FilterMode>(canManage ? 'all' : 'mine')
  const [search, setSearch]             = useState('')
  const [showModal, setShowModal]       = useState(false)
  const [editingTask, setEditingTask]   = useState<TaskSummary | null>(null)
  const [deletingTask, setDeletingTask] = useState<TaskSummary | null>(null)
  const [deleteSubmitting, setDeleteSubmitting] = useState(false)
  const [deleteError, setDeleteError]   = useState<string | null>(null)

  const fetchTasks = useCallback(async () => {
    setError(null)
    try {
      const params = new URLSearchParams({ projectId, limit: '50' })
      const res = await fetch(`/api/tasks?${params}`, { credentials: 'include' })
      const json = await res.json() as ApiResponse<PaginatedResponse<TaskSummary>>
      if (!res.ok || json.error) {
        setError(json.error ?? 'Failed to load tasks.')
        return
      }
      setTasks(json.data?.items ?? [])
    } catch {
      setError('Network error loading tasks.')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  const fetchMembers = useCallback(async () => {
    try {
      // includeSuperAdmins: a super admin can be given a task on any project
      // without being added to it, so they must appear in the assignee picker.
      const res = await fetch(`/api/projects/${projectId}/members?includeSuperAdmins=1`, { credentials: 'include' })
      if (!res.ok) return
      const json = await res.json() as ApiResponse<Member[]>
      if (json.data) setMembers(json.data)
    } catch {
      // Members are optional for the modal — fail silently
    }
  }, [projectId])

  useEffect(() => {
    void fetchTasks()
    void fetchMembers()
  }, [fetchTasks, fetchMembers])

  // Keep the header's progress in step with what happens here.
  useEffect(() => {
    if (loading || error) return
    onCountsChange?.(tasks.length, tasks.filter((t) => t.status === 'DONE').length)
  }, [tasks, loading, error, onCountsChange])

  async function handleStatusChange(taskId: string, status: TaskStatus): Promise<void> {
    // Optimistic update
    setTasks((prev) => prev.map((t) => t.id === taskId ? { ...t, status } : t))
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        // Revert on failure
        void fetchTasks()
      }
    } catch {
      void fetchTasks()
    }
  }

  function handleTaskCreated(task: TaskSummary) {
    setTasks((prev) => [task, ...prev])
  }

  function handleTaskUpdated(task: TaskSummary) {
    setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)))
  }

  async function handleDeleteConfirm() {
    if (!deletingTask) return
    setDeleteSubmitting(true)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/tasks/${deletingTask.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      const json = await res.json() as ApiResponse<{ id: string }>
      if (!res.ok || json.error) {
        setDeleteError(json.error ?? 'Failed to delete task.')
        return
      }
      setTasks((prev) => prev.filter((t) => t.id !== deletingTask.id))
      setDeletingTask(null)
    } catch {
      setDeleteError('Network error. Please try again.')
    } finally {
      setDeleteSubmitting(false)
    }
  }

  useEffect(() => {
    if (!deletingTask) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !deleteSubmitting) { setDeletingTask(null); setDeleteError(null) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deletingTask, deleteSubmitting])

  // ── Filtering ──────────────────────────────────────────────────────────────

  const filtered = tasks.filter((t) => {
    if (filter === 'mine' && t.assigneeId !== currentUserId) return false
    if (filter === 'TODO' && t.status !== 'TODO') return false
    if (filter === 'IN_PROGRESS' && t.status !== 'IN_PROGRESS') return false
    if (filter === 'DONE' && t.status !== 'DONE') return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return t.title.toLowerCase().includes(q) || (t.assigneeName?.toLowerCase().includes(q) ?? false)
    }
    return true
  })

  const grouped: Record<TaskStatus, TaskSummary[]> = {
    TODO:        filtered.filter((t) => t.status === 'TODO'),
    IN_PROGRESS: filtered.filter((t) => t.status === 'IN_PROGRESS'),
    DONE:        filtered.filter((t) => t.status === 'DONE'),
  }
  // A status filter shows only that group; otherwise all three.
  const visibleGroups: TaskStatus[] =
    filter === 'TODO' || filter === 'IN_PROGRESS' || filter === 'DONE' ? [filter] : ['TODO', 'IN_PROGRESS', 'DONE']
  const filtersActive = filter !== 'all' || search.trim() !== ''

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 space-y-5">

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        {canManage ? (
          <div role="group" aria-label="Filter tasks" className="flex flex-wrap rounded border border-border-default bg-surface-raised p-0.5">
            {(['all', 'mine', 'TODO', 'IN_PROGRESS', 'DONE'] as FilterMode[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={[
                  'px-3 h-8 max-lg:h-10 rounded-sm text-[13px] transition-colors duration-150',
                  filter === f
                    ? 'bg-text-primary text-background-primary font-medium'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                {f === 'all' ? 'All' : f === 'mine' ? 'My tasks' : STATUS_LABELS[f as TaskStatus]}
              </button>
            ))}
          </div>
        ) : (
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Showing your tasks</span>
        )}

        <label className="relative ml-auto w-full sm:w-56">
          <span className="sr-only">Search tasks</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks or people"
            className="w-full rounded border border-border-default bg-surface-raised pl-8 pr-3 h-9 max-lg:h-10 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
          />
        </label>

        {/* canCreate, not canManage: anyone on the project may raise a task,
            but only admins and the lead may edit or delete one. */}
        {canCreate && (
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center gap-1.5 rounded bg-accent hover:bg-accent-hover text-accent-on px-3.5 h-9 max-lg:h-10 font-mono text-[11px] uppercase tracking-wider transition-colors duration-150"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New task
          </button>
        )}
      </div>

      {/* Error */}
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-text-primary bg-status-danger/10 border border-status-danger/30 rounded px-3 py-2">
          <span>{error}</span>
          <button type="button" onClick={() => { setLoading(true); void fetchTasks() }} className="font-mono text-[11px] uppercase tracking-wider underline">
            Retry
          </button>
        </div>
      )}

      {/* Loading: same shells as the loaded groups */}
      {loading && (
        <div className="space-y-5" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-card border border-border-default bg-surface-raised">
              <div className="px-5 pt-4 pb-3 border-b border-border-default space-y-2">
                <div className="h-2.5 w-12 forge-shimmer bg-background-tertiary" />
                <div className="h-4 w-28 forge-shimmer bg-background-tertiary" />
              </div>
              {[0, 1].map((j) => (
                <div key={j} className="h-[60px] border-b border-border-default last:border-0 px-5 flex items-center">
                  <div className="h-3.5 w-1/2 forge-shimmer bg-background-tertiary" />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Task groups */}
      {!loading && !error && (
        tasks.length === 0 ? (
          <div className="rounded-card border border-dashed border-border-strong px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-text-primary">No tasks on this project yet</p>
            <p className="mt-1 text-sm text-text-secondary">
              {canCreate ? 'Use New task to add the first one.' : 'Tasks will appear here once they are added.'}
            </p>
          </div>
        ) : filtersActive && filtered.length === 0 ? (
          <div className="rounded-card border border-dashed border-border-strong px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-text-primary">No tasks match</p>
            <button
              type="button"
              onClick={() => { setFilter('all'); setSearch('') }}
              className="mt-2 font-mono text-[11px] uppercase tracking-wider text-text-secondary underline hover:text-text-primary"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {visibleGroups.map((s) => (
              <TaskGroup
                key={s}
                status={s}
                tasks={grouped[s]}
                projectId={projectId}
                currentUserId={currentUserId}
                canManage={canManage}
                onStatusChange={handleStatusChange}
                onEdit={setEditingTask}
                onDelete={setDeletingTask}
              />
            ))}
          </div>
        )
      )}

      {/* New task modal */}
      {showModal && (
        <TaskFormModal
          mode="create"
          projectId={projectId}
          members={members}
          onClose={() => setShowModal(false)}
          onSaved={handleTaskCreated}
        />
      )}

      {/* Edit task modal */}
      {editingTask && (
        <TaskFormModal
          mode="edit"
          projectId={projectId}
          members={members}
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={handleTaskUpdated}
        />
      )}

      {/* Delete confirmation */}
      {deletingTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-task-title"
            className="bg-surface-raised border border-border-default rounded-card w-full max-w-md mx-4 p-6 space-y-4 text-text-primary"
          >
            <h2 id="delete-task-title" className="text-lg font-semibold text-text-primary">Delete task?</h2>
            <p className="text-sm text-text-secondary">
              This will remove <span className="font-medium text-text-primary">&ldquo;{deletingTask.title}&rdquo;</span> from the project. This action cannot be undone.
            </p>
            {deleteError && (
              <div role="alert" className="text-sm text-text-primary bg-status-danger/10 border border-status-danger/30 rounded px-3 py-2">
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => { setDeletingTask(null); setDeleteError(null) }}
                disabled={deleteSubmitting}
                className="px-4 h-10 text-sm text-text-secondary hover:text-text-primary transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteConfirm()}
                disabled={deleteSubmitting}
                className="px-4 h-10 text-sm font-medium bg-status-danger text-accent-on rounded hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {deleteSubmitting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
