'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pencil, X } from 'lucide-react'

import ContributionBar from '@/components/ui/ContributionBar'
import { StatusPill, PriorityTag, DueDate } from '@/components/projects/ProjectBadges'
import type { ProjectDetail, ApiResponse, MemberSummary, PaginatedResponse } from '@/lib/types'

const VALID_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED', 'CANCELLED'] as const
const VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const

/**
 * Lazily loads the org's active users, once, the first time `enabled` turns true.
 * On a failed load the ref is released so the next open retries.
 */
export function useOrgUsers(enabled: boolean) {
  const [users, setUsers] = useState<MemberSummary[]>([])
  const [loading, setLoading] = useState(false)
  const loadedRef = useRef(false)

  useEffect(() => {
    if (!enabled || loadedRef.current) return
    loadedRef.current = true
    setLoading(true)
    let alive = true
    fetch('/api/users?limit=200', { credentials: 'include' })
      .then((r) => r.json())
      .then((json: ApiResponse<PaginatedResponse<MemberSummary>>) => {
        if (alive && json.data) setUsers(json.data.items)
      })
      .catch(() => { loadedRef.current = false })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [enabled])

  return { users, loading }
}

const fieldClass =
  'appearance-none bg-surface-raised border border-border-default rounded px-2 py-1 max-lg:min-h-10 font-mono text-xs text-text-primary focus:border-accent focus:outline-none disabled:opacity-60'

const iconBtn =
  'inline-flex items-center justify-center h-7 w-7 max-lg:h-10 max-lg:w-10 rounded text-text-muted hover:text-text-primary hover:bg-background-secondary transition-colors duration-150'

function Fact({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 bg-surface-raised px-4 py-3 ${className}`}>
      <dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{label}</dt>
      <dd className="mt-1.5 flex min-h-7 items-center gap-1.5">{children}</dd>
    </div>
  )
}

/**
 * The project's key facts in one strip at the top of the page: status,
 * priority, due date, lead and progress, each editable in place by admins.
 * (Replaces the "Project details" panel that sat at the bottom of Overview and
 * repeated the header badges.)
 */
export default function ProjectFacts({
  project,
  isAdmin,
  onProjectChange,
}: {
  project: ProjectDetail
  isAdmin: boolean
  onProjectChange: (next: ProjectDetail) => void
}) {
  const [editing, setEditing] = useState<null | 'status' | 'priority' | 'deadline' | 'lead'>(null)
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const { users: orgUsers, loading: orgUsersLoading } = useOrgUsers(editing === 'lead')

  async function patchField(payload: Record<string, unknown>) {
    setSaving(true)
    setFieldError(null)
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      const json = (await res.json()) as { data: unknown; error: string | null }
      if (!res.ok) {
        setFieldError(json.error ?? 'Failed to save')
        return
      }
      onProjectChange({ ...project, ...payload })
      setEditing(null)
    } catch {
      setFieldError('Network error')
    } finally {
      setSaving(false)
    }
  }

  async function changeLead(newLeadId: string | null) {
    setSaving(true)
    setFieldError(null)
    try {
      // The picker lists everyone in the org; a lead who is not on the project
      // yet is added to the team first so the roster stays consistent.
      let next = project
      if (newLeadId && !project.members.some((m) => m.userId === newLeadId)) {
        const addRes = await fetch(`/api/projects/${project.id}/members`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ userIds: [newLeadId] }),
        })
        const addJson = (await addRes.json()) as ApiResponse<ProjectDetail>
        if (!addRes.ok || !addJson.data) {
          setFieldError(addJson.error ?? 'Could not add the new lead to the project')
          return
        }
        next = addJson.data
      }
      const res = await fetch(`/api/projects/${project.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ leadId: newLeadId }),
      })
      const json = (await res.json()) as { data: unknown; error: string | null }
      if (!res.ok) {
        setFieldError(json.error ?? 'Failed to update lead')
        return
      }
      const newLeadName = newLeadId
        ? (next.members.find((m) => m.userId === newLeadId)?.name
           ?? orgUsers.find((u) => u.id === newLeadId)?.name
           ?? null)
        : null
      onProjectChange({
        ...next,
        leadId: newLeadId,
        leadName: newLeadName,
        members: next.members.map((m) => ({ ...m, isLead: m.userId === newLeadId })),
      })
      setEditing(null)
    } catch {
      setFieldError('Network error')
    } finally {
      setSaving(false)
    }
  }

  const memberIds = new Set(project.members.map((m) => m.userId))
  const nonMembers = orgUsers.filter((u) => !memberIds.has(u.id))
  const todayStr = new Date().toISOString().split('T')[0] ?? ''
  const deadlineStr = project.deadline
    ? new Date(project.deadline as unknown as string).toISOString().split('T')[0] ?? ''
    : ''
  const pct = project.totalTasks > 0 ? Math.round((project.doneTasks / project.totalTasks) * 100) : 0
  const done = project.status === 'COMPLETED' || project.status === 'ARCHIVED'

  const editBtn = (field: 'status' | 'priority' | 'deadline' | 'lead', label: string) =>
    isAdmin && (
      <button type="button" onClick={() => { setFieldError(null); setEditing(field) }} className={iconBtn} aria-label={label}>
        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    )
  const cancelBtn = (label: string) => (
    <button type="button" onClick={() => { setEditing(null); setFieldError(null) }} className={iconBtn} aria-label={label}>
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )

  return (
    <div className="mb-5">
      {/* gap-px over the border colour draws the hairlines between cells */}
      <dl className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-px overflow-hidden rounded-card border border-border-default bg-border-default">
        <Fact label="Status">
          {editing === 'status' ? (
            <>
              <select aria-label="Status" defaultValue={project.status} disabled={saving} autoFocus
                onChange={(e) => void patchField({ status: e.target.value })} className={fieldClass}>
                {VALID_STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
              {cancelBtn('Cancel status change')}
            </>
          ) : (
            <>
              <StatusPill status={project.status} />
              {editBtn('status', 'Change status')}
            </>
          )}
        </Fact>

        <Fact label="Priority">
          {editing === 'priority' ? (
            <>
              <select aria-label="Priority" defaultValue={project.priority} disabled={saving} autoFocus
                onChange={(e) => void patchField({ priority: e.target.value })} className={fieldClass}>
                {VALID_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              {cancelBtn('Cancel priority change')}
            </>
          ) : (
            <>
              <PriorityTag priority={project.priority} />
              {editBtn('priority', 'Change priority')}
            </>
          )}
        </Fact>

        {/* Full width on phones: the overdue chip needs the room */}
        <Fact label="Due" className="col-span-2 md:col-span-1">
          {editing === 'deadline' ? (
            <>
              <input type="date" aria-label="Deadline" defaultValue={deadlineStr} min={todayStr} disabled={saving} autoFocus
                className={`${fieldClass} [color-scheme:light] dark:[color-scheme:dark]`}
                onBlur={(e) => {
                  const val = e.target.value
                  if (val === deadlineStr) { setEditing(null); return }
                  void patchField({ deadline: val ? new Date(val).toISOString() : null })
                }} />
              {cancelBtn('Cancel deadline change')}
            </>
          ) : (
            <>
              <DueDate date={project.deadline as unknown as string | null} done={done} />
              {editBtn('deadline', 'Change deadline')}
            </>
          )}
        </Fact>

        <Fact label="Lead">
          {editing === 'lead' ? (
            <>
              <select aria-label="Project lead" defaultValue={project.leadId ?? ''} disabled={saving || orgUsersLoading} autoFocus
                onChange={(e) => void changeLead(e.target.value || null)} className={`${fieldClass} max-w-[11rem]`}>
                <option value="">{orgUsersLoading ? 'Loading...' : 'No lead'}</option>
                {project.members.length > 0 && (
                  <optgroup label="On this project">
                    {project.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
                  </optgroup>
                )}
                {nonMembers.length > 0 && (
                  <optgroup label="Add to project as lead">
                    {nonMembers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </optgroup>
                )}
              </select>
              {cancelBtn('Cancel lead change')}
            </>
          ) : (
            <>
              <span className={`truncate text-sm ${project.leadName ? 'font-medium text-text-primary' : 'text-text-muted'}`}>
                {project.leadName ?? 'No lead'}
              </span>
              {editBtn('lead', 'Change project lead')}
            </>
          )}
        </Fact>

        <div className="md:col-span-2 xl:col-span-1 min-w-0 bg-surface-raised px-4 py-3">
          <dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Progress</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <span className="text-lg font-semibold tabular-nums text-text-primary">{pct}%</span>
            <span className="font-mono text-xs tabular-nums text-text-secondary">
              {project.doneTasks} of {project.totalTasks} tasks done
            </span>
          </dd>
          <dd className="mt-1.5">
            <ContributionBar value={pct} showPercentage={false} />
          </dd>
        </div>
      </dl>
      {fieldError && (
        <p role="alert" className="mt-2 font-mono text-xs text-text-primary">
          <span className="text-status-danger" aria-hidden="true">●</span> {fieldError}
        </p>
      )}
    </div>
  )
}
