'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { AlertTriangle, Check, X } from 'lucide-react'
import Link from 'next/link'

import Avatar from '@/components/ui/Avatar'
import StatusDot from '@/components/ui/StatusDot'
import Badge from '@/components/ui/Badge'
import ActivityStrip from '@/components/people/ActivityStrip'
import { useToast } from '@/components/ui/Toast'
import type { MemberDetail, ApiResponse } from '@/lib/types'

// ─── Types ───────────────────────────────────────────────────────────────────

interface MemberSlideOverProps {
  memberId: string | null
  isAdmin: boolean
  isSuperAdmin?: boolean
  /** Base admins + super-admins may assign custom roles (create/edit is in RolesManager). */
  canManageRoles?: boolean
  currentUserId?: string   // required for employee guard
  onClose: () => void
  /** Called after a successful removal so the parent can refresh its list. */
  onRemoved?: (userId: string) => void
  /** Called after a successful role change so the parent can update its list. */
  onRoleChanged?: (userId: string, role: string) => void
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function timeAgo(date: Date | string | null): string {
  if (!date) return 'never'
  const diff = Date.now() - new Date(date).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function formatDate(dateStr: string): string {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

// Pills keep their state colour on the border/tint; the text stays at body
// contrast (orange/red text on white is below AA in the light theme).
const PRIORITY_CLASSES: Record<string, string> = {
  CRITICAL: 'border-status-danger bg-status-danger/10 text-text-primary',
  HIGH: 'border-accent text-accent-ink',
  MEDIUM: 'border-border-strong text-text-secondary',
  LOW: 'border-border-default text-text-muted',
}

const STATUS_CLASSES: Record<string, string> = {
  ACTIVE: 'border-status-success text-accent-ink',
  ON_HOLD: 'border-status-warning bg-status-warning/10 text-text-primary',
  COMPLETED: 'border-border-strong text-text-secondary',
  ARCHIVED: 'border-border-default text-text-muted',
}

// ─── Section building blocks ──────────────────────────────────────────────────

/** A distinct raised surface with a mono label above a real title. */
function PanelSection({ id, label, title, children }: {
  id: string
  label: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section aria-labelledby={id} className="bg-surface-raised border border-border-default rounded-card shadow-sm">
      <header className="px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{label}</p>
        <h3 id={id} className="mt-0.5 font-sans text-base font-semibold text-text-primary">{title}</h3>
      </header>
      <div className="px-4 sm:px-5 py-4">{children}</div>
    </section>
  )
}

function SubHeading({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h4 className="mb-1 flex items-baseline gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
      {children}
      {count !== undefined && <span className="tabular-nums text-text-secondary">{count}</span>}
    </h4>
  )
}

function ActionHeading({ children, danger = false }: { children: React.ReactNode; danger?: boolean }) {
  return (
    <h4 className={`font-sans text-sm font-semibold ${danger ? 'text-status-danger' : 'text-text-primary'}`}>
      {children}
    </h4>
  )
}

function ActionHint({ children }: { children: React.ReactNode }) {
  return <p className="font-sans text-xs text-text-secondary leading-relaxed">{children}</p>
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function MemberSlideOver({ memberId: memberIdProp, isAdmin, isSuperAdmin = false, canManageRoles = false, currentUserId, onClose, onRemoved, onRoleChanged }: MemberSlideOverProps) {
  // CLIENT-SIDE GUARD: employee cannot view another user's profile
  // The API also enforces this (403), but we also never open the panel.
  // Computed instead of an early return so the hooks below always run in order.
  const blocked = !!memberIdProp && !isAdmin && !!currentUserId && memberIdProp !== currentUserId
  const memberId = blocked ? null : memberIdProp
  const [member, setMember] = useState<MemberDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Admin send notification state
  const [notifTitle, setNotifTitle] = useState('')
  const [notifBody, setNotifBody] = useState('')
  const [sending, setSending] = useState(false)

  // Password reset state
  const [resettingPassword, setResettingPassword] = useState(false)
  const [resetResult, setResetResult] = useState<string | null>(null)
  const [showTempPassword, setShowTempPassword] = useState(false)

  // Remove member state
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [removing, setRemoving] = useState(false)

  // Change role state
  const [changingRole, setChangingRole] = useState(false)
  const [customRoles, setCustomRoles] = useState<{ id: string; name: string }[]>([])

  const { addToast } = useToast()

  // Focus trap ref
  const panelRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  // Mount the panel only while open (plus the 300ms slide-out) so a closed panel
  // does not sit off-screen in the tab order and the accessibility tree.
  const isOpen = !!memberId
  const [rendered, setRendered] = useState(isOpen)
  const [shown, setShown] = useState(false)

  // ── Fetch member detail ────────────────────────────────────────────────────

  const fetchMember = useCallback(async (id: string) => {
    setLoading(true)
    setError(null)
    setMember(null)
    try {
      const res = await fetch(`/api/users/${id}/detail`, { credentials: 'include' })
      const json = (await res.json()) as ApiResponse<MemberDetail>
      if (!res.ok || json.error) {
        setError(json.error ?? 'Failed to load member')
        return
      }
      setMember(json.data)
    } catch {
      setError('Network error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (memberId) {
      void fetchMember(memberId)
      setNotifTitle('')
      setNotifBody('')
    }
  }, [memberId, fetchMember])

  // Admins + super-admins: load available custom roles for the assignment control.
  useEffect(() => {
    if (!memberId || !canManageRoles) return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/admin/roles', { credentials: 'include' })
        const json = (await res.json()) as ApiResponse<{ id: string; name: string }[]>
        if (!cancelled && res.ok && json.data) setCustomRoles(json.data)
      } catch { /* non-fatal */ }
    })()
    return () => { cancelled = true }
  }, [memberId, canManageRoles])

  // ── Open / close: mount, slide, move focus in and back out ────────────────

  useEffect(() => {
    if (isOpen) {
      if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
        returnFocusRef.current = document.activeElement
      }
      setRendered(true)
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setShown(true)
          closeBtnRef.current?.focus()
        })
      })
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2) }
    }
    setShown(false)
    const back = returnFocusRef.current
    returnFocusRef.current = null
    if (back && document.contains(back)) back.focus()
    const t = setTimeout(() => setRendered(false), 300)
    return () => clearTimeout(t)
  }, [isOpen])

  // ── Keyboard: Escape to close, Tab stays inside the open panel ─────────────

  useEffect(() => {
    if (!isOpen) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key !== 'Tab' || !panelRef.current) return
      const focusables = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault(); first.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [isOpen, onClose])

  // ── Body scroll lock when open ─────────────────────────────────────────────

  useEffect(() => {
    if (memberId) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => { document.body.style.overflow = '' }
  }, [memberId])

  // ── Admin: send notification ───────────────────────────────────────────────

  const handleSendNotification = async () => {
    if (!member || !notifTitle.trim() || !notifBody.trim()) return
    setSending(true)
    try {
      const res = await fetch('/api/notifications/admin-send', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: member.id,
          title: notifTitle.trim(),
          body: notifBody.trim(),
        }),
      })
      if (res.ok) {
        addToast('success', 'Notification sent')
        setNotifTitle('')
        setNotifBody('')
      } else {
        addToast('error', 'Failed to send notification')
      }
    } catch {
      addToast('error', 'Network error')
    } finally {
      setSending(false)
    }
  }

  const handleRemoveMember = async () => {
    if (!member || removing) return
    setRemoving(true)
    try {
      const res = await fetch(`/api/users/${member.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      const json = await res.json() as ApiResponse<{ id: string; name: string }>
      if (!res.ok || json.error) {
        addToast('error', json.error ?? 'Failed to remove member')
        return
      }
      addToast('success', `${member.name} has been removed`)
      onRemoved?.(member.id)
      onClose()
    } catch {
      addToast('error', 'Network error')
    } finally {
      setRemoving(false)
      setConfirmingRemove(false)
    }
  }

  const handleChangeRole = async (newRole: 'ADMIN' | 'EMPLOYEE') => {
    if (!member || changingRole || member.role === newRole) return
    setChangingRole(true)
    try {
      const res = await fetch(`/api/users/${member.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      })
      const json = await res.json() as ApiResponse<{ id: string; name: string; role: string }>
      if (!res.ok || json.error || !json.data) {
        addToast('error', json.error ?? 'Failed to change role')
        return
      }
      setMember((prev) => (prev ? { ...prev, role: json.data!.role as MemberDetail['role'] } : prev))
      onRoleChanged?.(member.id, json.data.role)
      addToast('success', `${member.name} is now ${json.data.role === 'ADMIN' ? 'an Admin' : 'an Employee'}`)
    } catch {
      addToast('error', 'Network error')
    } finally {
      setChangingRole(false)
    }
  }

  const handleAssignCustomRole = async (customRoleId: string | null) => {
    if (!member || changingRole) return
    setChangingRole(true)
    try {
      const res = await fetch(`/api/users/${member.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customRoleId }),
      })
      const json = await res.json() as ApiResponse<{ id: string; name: string; role: string; customRoleId: string | null }>
      if (!res.ok || json.error || !json.data) {
        addToast('error', json.error ?? 'Failed to assign role')
        return
      }
      const assigned = customRoles.find((r) => r.id === json.data!.customRoleId)
      setMember((prev) => (prev ? {
        ...prev,
        role: json.data!.role as MemberDetail['role'],
        customRoleId: json.data!.customRoleId,
        customRoleName: assigned?.name ?? null,
      } : prev))
      onRoleChanged?.(member.id, json.data.role)
      addToast('success', assigned ? `${member.name} assigned to ${assigned.name}` : `${member.name}'s custom role cleared`)
    } catch {
      addToast('error', 'Network error')
    } finally {
      setChangingRole(false)
    }
  }

  const handleResetPassword = async () => {
    if (!member) return
    setResettingPassword(true)
    setResetResult(null)
    try {
      const res = await fetch(`/api/admin/users/${member.id}/reset-password`, {
        method: 'POST',
        credentials: 'include',
      })
      const json = await res.json() as { data: { temporaryPassword: string } | null; error: string | null }
      if (!res.ok || !json.data) {
        addToast('error', json.error ?? 'Failed to reset password')
        return
      }
      setResetResult(json.data.temporaryPassword)
      setShowTempPassword(true)
      // Refresh member data to clear tempPassword display
      void fetchMember(member.id)
      addToast('success', 'Password reset — share new credentials with user')
    } catch {
      addToast('error', 'Network error')
    } finally {
      setResettingPassword(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  if (!rendered) return null

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${
          shown ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={member ? `Member profile: ${member.name}` : 'Member profile'}
        aria-hidden={isOpen ? undefined : true}
        className={`fixed top-0 right-0 z-50 h-full w-full max-w-md sm:max-w-lg bg-background-primary border-l border-border-default shadow-2xl flex flex-col transform transition-transform duration-300 ease-in-out ${
          shown ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* ── Header bar ──────────────────────────────────────── */}
        <div className="flex items-center justify-between px-5 py-4 bg-surface-raised border-b border-border-default shrink-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
            Member Profile
          </p>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 -my-3 -mr-3 items-center justify-center rounded-full text-text-secondary hover:text-text-primary hover:bg-background-tertiary transition-colors"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* ── Scrollable content ──────────────────────────────── */}
        <div className="flex-1 overflow-y-auto">
          {loading && (
            <div className="px-4 sm:px-5 py-5 space-y-4" aria-busy="true" aria-label="Loading profile">
              <div className="shimmer h-44" />
              <div className="shimmer h-40" />
              <div className="shimmer h-56" />
            </div>
          )}

          {error && !loading && (
            <div className="px-4 sm:px-5 py-5">
              <div role="alert" className="bg-surface-raised border border-border-default rounded-card p-5">
                <p className="font-sans text-[15px] font-semibold text-text-primary">Couldn&apos;t load this profile</p>
                <p className="mt-1 font-sans text-sm text-text-secondary">{error}</p>
                <button
                  type="button"
                  onClick={() => memberId && void fetchMember(memberId)}
                  className="mt-4 h-9 max-lg:h-10 px-4 border border-border-strong rounded-card font-mono text-xs tracking-widest text-text-primary hover:border-accent hover:text-accent-ink transition-colors"
                >
                  RETRY
                </button>
              </div>
            </div>
          )}

          {member && !loading && (
            <div className="px-4 sm:px-5 py-5 space-y-4">

              {/* ── 1. Profile: who this is (the one accent-ruled block) ── */}
              <section
                aria-labelledby="member-profile-name"
                className="bg-surface-raised border border-border-default border-l-[3px] border-l-accent rounded-card shadow-sm"
              >
                <div className="flex items-start gap-4 p-4 sm:p-5">
                  <div className="relative shrink-0">
                    <Avatar name={member.name} avatarUrl={member.avatarUrl} size="xl" />
                    <span className="absolute bottom-0 right-0">
                      <StatusDot status={member.currentStatus} size="sm" />
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 id="member-profile-name" className="font-sans text-xl font-semibold leading-tight text-text-primary break-words">
                      {member.name}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap gap-2 items-center">
                      <Badge label={member.role} variant="role" value={member.role} />
                      {member.customRoleName && (
                        <span className="inline-block border border-border-strong px-2 py-0.5 font-mono text-[11px] tracking-widest uppercase text-text-secondary">
                          {member.customRoleName}
                        </span>
                      )}
                      {member.isOnboarding && (
                        <span className="inline-block border border-status-warning/50 px-2 py-0.5 font-mono text-[11px] tracking-widest uppercase text-text-secondary">
                          Onboarding
                        </span>
                      )}
                    </div>
                    {member.email && (
                      <p className="mt-2 font-sans text-sm text-text-secondary break-all">
                        {member.email}
                      </p>
                    )}
                    <p className="mt-0.5 font-sans text-sm text-text-secondary">
                      <span className={member.currentStatus === 'WORKING' ? 'font-medium text-accent-ink' : 'text-text-secondary'}>
                        {member.currentStatus === 'WORKING' ? 'Working now' : 'Not working'}
                      </span>
                      {member.lastSeenAt && (
                        <span className="text-text-muted"> · last seen {timeAgo(member.lastSeenAt)}</span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Key numbers */}
                <dl className="grid grid-cols-3 divide-x divide-border-default border-t border-border-default">
                  {[
                    { label: 'Projects', value: member.projects.length },
                    { label: 'Tickets raised', value: member.ticketsRaisedCount },
                    { label: 'Tickets helped', value: member.ticketsHelpedCount },
                  ].map((s) => (
                    <div key={s.label} className="px-3 py-3 text-center">
                      <dd className="font-sans text-2xl font-semibold leading-none tabular-nums text-accent-ink">
                        {s.value}
                      </dd>
                      <dt className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-text-muted">
                        {s.label}
                      </dt>
                    </div>
                  ))}
                </dl>
              </section>

              {/* ── 2. Activity: what they are doing this week ───────── */}
              <PanelSection id="member-activity" label="Activity" title="This week">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <ActivityStrip activity={member.activityThisWeek} />
                  <p className="font-sans text-sm text-text-secondary">
                    <span className="font-semibold tabular-nums text-text-primary">
                      {member.activityThisWeek.slice(-7).filter((d) => d.wasActive).length}
                    </span>{' '}
                    of 7 days active
                  </p>
                </div>

                {member.inProgressTasks.length === 0 &&
                  member.completedTasksThisWeek.length === 0 &&
                  member.dailyLogsThisWeek.length === 0 && (
                  <p className="mt-4 font-sans text-sm text-text-secondary">
                    No tasks in progress, nothing completed and no daily logs this week.
                  </p>
                )}

                {member.inProgressTasks.length > 0 && (
                  <div className="mt-5">
                    <SubHeading count={member.inProgressTasks.length}>In progress</SubHeading>
                    <ul className="divide-y divide-border-default border-y border-border-default">
                      {member.inProgressTasks.map((t) => {
                        const priCls = PRIORITY_CLASSES[t.priority] ?? 'border-border-default text-text-muted'
                        return (
                          <li key={t.id} className="py-2.5">
                            <div className="flex items-start justify-between gap-3">
                              <p className={`min-w-0 font-sans text-sm font-medium leading-snug ${t.isOverdue ? 'text-status-danger' : 'text-text-primary'}`}>
                                {t.title}
                              </p>
                              <span className={`shrink-0 font-mono text-[11px] tracking-widest border px-1.5 py-0.5 ${priCls}`}>
                                {t.priority}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-3">
                              <p className="min-w-0 truncate font-sans text-xs text-text-secondary">
                                {t.projectName}
                              </p>
                              {t.dueDate && (
                                <p className={`shrink-0 font-mono text-[11px] tabular-nums ${t.isOverdue ? 'text-status-danger font-semibold' : 'text-text-muted'}`}>
                                  {t.isOverdue ? 'Overdue · ' : 'Due '}
                                  {new Date(t.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                </p>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}

                {member.completedTasksThisWeek.length > 0 && (
                  <div className="mt-5">
                    <SubHeading count={member.completedTasksThisWeek.length}>Completed</SubHeading>
                    <ul className="divide-y divide-border-default border-y border-border-default">
                      {member.completedTasksThisWeek.map((t) => (
                        <li key={t.id} className="flex items-start gap-2.5 py-2.5">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="font-sans text-sm text-text-primary leading-snug">{t.title}</p>
                            <p className="mt-0.5 font-sans text-xs text-text-secondary">
                              {t.projectName} · <span className="text-text-muted">{timeAgo(t.completedAt)}</span>
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {member.dailyLogsThisWeek.length > 0 && (
                  <div className="mt-5">
                    <SubHeading count={member.dailyLogsThisWeek.length}>Daily logs</SubHeading>
                    <ul className="space-y-2">
                      {member.dailyLogsThisWeek.map((log) => (
                        <li key={log.date} className="bg-surface-highlight border border-border-default rounded-lg px-3 py-2.5">
                          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-text-muted">
                            {formatDate(log.date)}
                          </p>
                          <p className="mt-1 font-sans text-sm text-text-primary leading-relaxed">
                            {log.workSummary}
                          </p>
                          {log.notes && (
                            <p className="mt-1 font-sans text-xs text-text-secondary leading-relaxed">
                              {log.notes}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </PanelSection>

              {/* ── 3. Projects ──────────────────────────────────────── */}
              <PanelSection
                id="member-projects"
                label="Projects"
                title={member.projects.length === 1 ? '1 project' : `${member.projects.length} projects`}
              >
                {member.projects.length === 0 ? (
                  <p className="font-sans text-sm text-text-secondary">
                    Not on any projects yet. Members are added from inside each project.
                  </p>
                ) : (
                  <ul className="-my-1 divide-y divide-border-default">
                    {member.projects.map((p) => {
                      const statusCls = STATUS_CLASSES[p.status] ?? 'border-border-default text-text-muted'
                      const done = p.myDoneTaskCount
                      const total = p.myTaskCount
                      const pct = total > 0 ? Math.round((done / total) * 100) : 0
                      return (
                        <li key={p.id}>
                          <Link
                            href={`/dashboard/projects/${p.id}`}
                            className="group -mx-2 block rounded-lg px-2 py-3 hover:bg-surface-highlight transition-colors"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <p className="min-w-0 truncate font-sans text-sm font-medium text-text-primary group-hover:text-accent-ink transition-colors">
                                {p.name}
                              </p>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {p.isLead && (
                                  <span className="font-mono text-[11px] tracking-widest text-accent-ink border border-accent/50 px-1.5 py-0.5">
                                    LEAD
                                  </span>
                                )}
                                <span className={`font-mono text-[11px] tracking-widest border px-1.5 py-0.5 ${statusCls}`}>
                                  {p.status.replace('_', ' ')}
                                </span>
                              </div>
                            </div>
                            <div className="mt-2 flex items-center gap-3">
                              <div className="h-1.5 flex-1 bg-background-tertiary rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-accent rounded-full transition-[width]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-secondary">
                                {total > 0 ? `${done}/${total} tasks` : 'No tasks'}
                              </span>
                            </div>
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </PanelSection>

              {/* ── 4. Admin actions ─────────────────────────────────── */}
              {isAdmin && (
                <PanelSection id="member-admin" label="Admin" title="Admin actions">
                  <div className="-my-4 divide-y divide-border-default">

                  {/* Change role — SUPER_ADMIN only. Not shown for other SUPER_ADMINs
                       or the viewer's own profile. Toggles between EMPLOYEE and ADMIN. */}
                  {isSuperAdmin &&
                    member.role !== 'SUPER_ADMIN' &&
                    member.id !== currentUserId && (
                    <div className="py-4 space-y-3">
                      <ActionHeading>Base role</ActionHeading>
                      <div className="flex gap-2" role="group" aria-label="Base role">
                        {(['EMPLOYEE', 'ADMIN'] as const).map((r) => {
                          const active = member.role === r
                          return (
                            <button
                              key={r}
                              type="button"
                              aria-pressed={active}
                              onClick={() => void handleChangeRole(r)}
                              disabled={changingRole || active}
                              className={`flex-1 h-9 max-lg:h-10 rounded-card font-mono text-xs tracking-widest border transition-colors disabled:cursor-not-allowed ${
                                active
                                  ? 'border-accent bg-accent text-accent-on'
                                  : 'border-border-strong text-text-secondary hover:border-accent hover:text-accent-ink disabled:opacity-40'
                              }`}
                            >
                              {changingRole && !active ? '...' : r}
                            </button>
                          )
                        })}
                      </div>
                      <ActionHint>
                        Admins can manage members, projects, tickets and reports. Takes effect on the user&apos;s next request.
                      </ActionHint>
                    </div>
                  )}

                  {/* Custom role assignment — admins + super-admins (separate from
                       the base-role toggle above, which is super-admin only). */}
                  {canManageRoles &&
                    member.role !== 'SUPER_ADMIN' &&
                    member.id !== currentUserId && (
                    <div className="py-4 space-y-2">
                      <ActionHeading>Custom role</ActionHeading>
                      <ActionHint>
                        Grant a specific set of permissions. Build or edit roles from &ldquo;Manage Roles&rdquo;.
                      </ActionHint>
                      {customRoles.length === 0 ? (
                        <p className="font-sans text-sm text-text-secondary">No custom roles yet.</p>
                      ) : (
                        <select
                          aria-label="Custom role"
                          value={member.customRoleId ?? ''}
                          onChange={(e) => void handleAssignCustomRole(e.target.value || null)}
                          disabled={changingRole}
                          className="w-full h-9 max-lg:h-10 rounded-card border border-border-strong bg-surface-raised px-3 font-sans text-sm text-text-primary focus:outline-none focus:border-accent disabled:opacity-40"
                        >
                          <option value="">No custom role</option>
                          {customRoles.map((r) => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {/* Password management (not shown for SUPER_ADMIN accounts) */}
                  {member.role !== 'SUPER_ADMIN' &&
                    (isSuperAdmin || member.role === 'EMPLOYEE') && (
                    <div className="py-4 space-y-3">
                      <ActionHeading>Password</ActionHeading>

                      {/* Current temp password (if user hasn't changed yet) */}
                      {member.mustChangePassword && member.tempPassword && !resetResult && (
                        <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-500/40 rounded-lg px-3 py-2">
                          <p className="flex items-center gap-1.5 font-mono text-[11px] text-amber-800 dark:text-amber-400 tracking-widest uppercase mb-1">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            Temp password (user hasn&apos;t changed it yet)
                          </p>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm text-text-primary flex-1 break-all">
                              {showTempPassword ? member.tempPassword : '••••••••••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowTempPassword((v) => !v)}
                              className="font-mono text-[11px] text-text-secondary hover:text-accent-ink tracking-widest transition-colors max-lg:min-h-10 max-lg:px-2"
                            >
                              {showTempPassword ? 'HIDE' : 'SHOW'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Reset result (new temp password just generated) */}
                      {resetResult && (
                        <div className="bg-accent/10 border border-accent/50 rounded-lg px-3 py-2">
                          <p className="flex items-center gap-1.5 font-mono text-[11px] text-accent-ink tracking-widest uppercase mb-1">
                            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                            New temp password. Share with the user:
                          </p>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm text-text-primary font-bold flex-1 break-all">
                              {showTempPassword ? resetResult : '••••••••••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowTempPassword((v) => !v)}
                              className="font-mono text-[11px] text-text-secondary hover:text-accent-ink tracking-widest transition-colors max-lg:min-h-10 max-lg:px-2"
                            >
                              {showTempPassword ? 'HIDE' : 'SHOW'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Password status when already changed */}
                      {!member.mustChangePassword && !resetResult && (
                        <p className="flex items-center gap-1.5 font-sans text-sm text-text-secondary">
                          <Check className="h-3.5 w-3.5 shrink-0 text-accent-ink" aria-hidden="true" />
                          User has set their own password
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleResetPassword()}
                        disabled={resettingPassword}
                        className="w-full h-9 max-lg:h-10 rounded-card border border-border-strong text-text-primary font-mono text-xs tracking-widest hover:border-status-danger hover:text-status-danger transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {resettingPassword ? 'RESETTING...' : 'RESET PASSWORD'}
                      </button>
                      <ActionHint>
                        Generates a new temp password and forces the user to change it on next login.
                      </ActionHint>
                    </div>
                  )}

                  {/* Send Notification */}
                  <div className="py-4 space-y-2">
                    <ActionHeading>Send a notification</ActionHeading>
                    <input
                      type="text"
                      aria-label="Notification title"
                      placeholder="Title"
                      value={notifTitle}
                      onChange={(e) => setNotifTitle(e.target.value)}
                      className="w-full h-9 max-lg:h-10 rounded-card border border-border-strong bg-surface-raised px-3 font-sans text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent transition-colors"
                    />
                    <textarea
                      aria-label="Notification message"
                      placeholder="Message"
                      value={notifBody}
                      onChange={(e) => setNotifBody(e.target.value)}
                      rows={3}
                      className="w-full rounded-card border border-border-strong bg-surface-raised px-3 py-2 font-sans text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent transition-colors resize-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendNotification()}
                      disabled={sending || !notifTitle.trim() || !notifBody.trim()}
                      className="w-full h-9 max-lg:h-10 rounded-card bg-accent text-accent-on font-mono text-xs tracking-widest hover:bg-accent-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {sending ? 'SENDING...' : 'SEND NOTIFICATION'}
                    </button>
                  </div>

                  {/* Remove member — admin can remove EMPLOYEE; super_admin can also remove ADMIN.
                       Never shown for SUPER_ADMIN target or for the viewer's own profile. */}
                  {member.role !== 'SUPER_ADMIN' &&
                    member.id !== currentUserId &&
                    (isSuperAdmin || member.role === 'EMPLOYEE') && (
                    <div className="py-4 space-y-3">
                      <ActionHeading danger>Remove member</ActionHeading>
                      <ActionHint>
                        Deactivates this account. {member.name.split(' ')[0]} won&apos;t be able to log in or appear in lists. Their task and ticket history is preserved.
                      </ActionHint>
                      {!confirmingRemove ? (
                        <button
                          type="button"
                          onClick={() => setConfirmingRemove(true)}
                          className="w-full h-9 max-lg:h-10 rounded-card border border-status-danger text-status-danger font-mono text-xs tracking-widest hover:bg-status-danger hover:text-white transition-colors"
                        >
                          REMOVE MEMBER
                        </button>
                      ) : (
                        <div className="space-y-2">
                          <p role="alert" className="font-sans text-sm font-medium text-status-danger leading-relaxed">
                            Are you sure? This will deactivate {member.name}&apos;s account immediately.
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmingRemove(false)}
                              disabled={removing}
                              className="flex-1 h-9 max-lg:h-10 rounded-card border border-border-strong text-text-secondary font-mono text-xs tracking-widest hover:text-text-primary transition-colors disabled:opacity-40"
                            >
                              CANCEL
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember()}
                              disabled={removing}
                              className="flex-1 h-9 max-lg:h-10 rounded-card bg-status-danger text-white font-mono text-xs tracking-widest hover:opacity-90 transition-opacity disabled:opacity-40"
                            >
                              {removing ? 'REMOVING...' : 'CONFIRM REMOVE'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                </PanelSection>
              )}

              {/* Bottom spacer */}
              <div className="h-2" />
            </div>
          )}
        </div>
      </div>
    </>
  )
}
