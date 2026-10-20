'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/authStore'
import { userCan } from '@/lib/permissions'
import TicketStatusBadge from '@/components/tickets/TicketStatusBadge'

interface TicketDetail {
  id: string; title: string; description: string; status: string
  projectId: string; projectName: string
  raisedById: string; raisedByName: string; raisedByAvatar: string | null
  helperId: string | null; helperName: string | null; helperAvatar: string | null
  createdAt: string; editedAt: string | null; acceptedAt: string | null; completedAt: string | null; cancelledAt: string | null
}

interface TicketComment {
  id: string
  body: string
  createdAt: string
  authorId: string
  authorName: string
  authorAvatar: string | null
  authorRole: string
}

function fmt(dateStr: string | null) {
  if (!dateStr) return '—'
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function TicketDetailPage() {
  const router = useRouter()
  const params = useParams()
  const { loading } = useAuth()
  const { user } = useAuthStore()
  const [ticket, setTicket] = useState<TicketDetail | null>(null)
  const [comments, setComments] = useState<TicketComment[]>([])
  const [reply, setReply] = useState('')
  const [posting, setPosting] = useState(false)
  const [replyError, setReplyError] = useState<string | null>(null)
  const [fetching, setFetching] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [confirmAccept, setConfirmAccept] = useState(false)
  const [confirmComplete, setConfirmComplete] = useState(false)
  const [confirmResolve, setConfirmResolve] = useState(false)

  // Edit ticket details
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // Assign to teammate (admin)
  const [assignableUsers, setAssignableUsers] = useState<{ id: string; name: string }[]>([])
  const [assignTo, setAssignTo] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [assignError, setAssignError] = useState<string | null>(null)

  const fetchTicket = useCallback(async () => {
    setFetching(true)
    try {
      const res = await fetch(`/api/tickets/${params.id as string}`, { credentials: 'include' })
      const json = await res.json() as { data: TicketDetail | null }
      if (json.data) setTicket(json.data)
    } finally {
      setFetching(false)
    }
  }, [params.id])

  const fetchComments = useCallback(async () => {
    const res = await fetch(`/api/tickets/${params.id as string}/comments`, { credentials: 'include' })
    if (!res.ok) return
    const json = await res.json() as { data: TicketComment[] | null }
    if (json.data) setComments(json.data)
  }, [params.id])

  useEffect(() => {
    if (!loading) {
      if (!user) { router.push('/login'); return }
      void fetchTicket()
      void fetchComments()
    }
  }, [loading, user, router, fetchTicket, fetchComments])

  // Non-admins may view tickets they raised OR were assigned to — redirect otherwise
  useEffect(() => {
    if (
      ticket && user &&
      !userCan(user, 'tickets.manage') &&
      ticket.raisedById !== user.id &&
      ticket.helperId !== user.id
    ) {
      router.replace('/dashboard/tickets')
    }
  }, [ticket, user, router])

  // Admins: load the roster of teammates a ticket can be assigned to.
  useEffect(() => {
    if (!user || !userCan(user, 'tickets.manage')) return
    void (async () => {
      try {
        const res = await fetch('/api/users?limit=100', { credentials: 'include' })
        const json = await res.json() as { data: { items?: { id: string; name: string }[] } | { id: string; name: string }[] | null }
        const items = Array.isArray(json.data) ? json.data : (json.data?.items ?? [])
        setAssignableUsers(items.map((u) => ({ id: u.id, name: u.name })))
      } catch { /* non-fatal */ }
    })()
  }, [user])

  async function doAction(endpoint: string) {
    if (!ticket) return
    setActionLoading(true)
    try {
      await fetch(`/api/tickets/${ticket.id}/${endpoint}`, { method: 'POST', credentials: 'include' })
      await fetchTicket()
    } finally {
      setActionLoading(false)
      setConfirmAccept(false)
      setConfirmComplete(false)
      setConfirmResolve(false)
    }
  }

  async function doAssign() {
    if (!ticket || !assignTo || assigning) return
    setAssigning(true)
    setAssignError(null)
    try {
      const res = await fetch(`/api/tickets/${ticket.id}/assign`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ helperId: assignTo }),
      })
      const json = await res.json() as { data: { helperName: string } | null; error: string | null }
      if (!res.ok || json.error) {
        setAssignError(json.error ?? 'Failed to assign ticket')
        return
      }
      setAssignTo('')
      await fetchTicket()
    } catch {
      setAssignError('Network error. Please try again.')
    } finally {
      setAssigning(false)
    }
  }

  function startEdit() {
    if (!ticket) return
    setEditTitle(ticket.title)
    setEditDesc(ticket.description)
    setEditError(null)
    setEditing(true)
  }

  async function saveEdit() {
    if (!ticket || savingEdit) return
    if (editTitle.trim().length < 5) { setEditError('Title must be at least 5 characters'); return }
    if (editDesc.trim().length < 20) { setEditError('Description must be at least 20 characters'); return }
    setSavingEdit(true)
    setEditError(null)
    try {
      const res = await fetch(`/api/tickets/${ticket.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: editTitle.trim(), description: editDesc.trim() }),
      })
      const json = await res.json() as { data: { title: string; description: string; editedAt: string } | null; error: string | null }
      if (!res.ok || !json.data) {
        setEditError(json.error ?? 'Failed to save changes')
        return
      }
      setTicket((prev) => prev ? { ...prev, title: json.data!.title, description: json.data!.description, editedAt: json.data!.editedAt } : prev)
      setEditing(false)
    } catch {
      setEditError('Network error. Please try again.')
    } finally {
      setSavingEdit(false)
    }
  }

  async function postReply() {
    if (!ticket || posting) return
    const body = reply.trim()
    if (body.length === 0) return
    setPosting(true)
    setReplyError(null)
    try {
      const res = await fetch(`/api/tickets/${ticket.id}/comments`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      })
      const json = await res.json() as { data: TicketComment | null; error: string | null }
      if (!res.ok || !json.data) {
        setReplyError(json.error ?? 'Failed to post reply')
        return
      }
      setComments((prev) => [...prev, json.data!])
      setReply('')
    } catch {
      setReplyError('Network error. Please try again.')
    } finally {
      setPosting(false)
    }
  }

  // Skeleton only on first load: later refetches (after accept/assign/edit) keep the page in place.
  if (loading || !user || (fetching && !ticket)) return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6" aria-busy="true">
      <span className="sr-only">Loading ticket</span>
      <div className="max-w-5xl mx-auto">
        <div className="shimmer h-5 w-32 rounded mb-5" />
        <div className="grid gap-4 lg:gap-6 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
          <div className="flex flex-col gap-4">
            <div className="shimmer h-56 rounded-card" />
            <div className="shimmer h-48 rounded-card" />
          </div>
          <div className="shimmer h-72 rounded-card" />
        </div>
      </div>
    </div>
  )
  if (!ticket) return (
    <div className="flex-1 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto bg-surface-raised border border-border-default rounded-card p-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-1">Help ticket</p>
        <h1 className="text-[17px] font-semibold text-text-primary mb-1">Ticket not found</h1>
        <p className="text-sm text-text-secondary mb-4">It may have been removed, or you may not have access to it.</p>
        <button type="button" onClick={() => router.push('/dashboard/tickets')} className="h-9 max-lg:h-10 px-4 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">
          ← Back to Tickets
        </button>
      </div>
    </div>
  )

  const isRaiser  = ticket.raisedById === user.id
  const isHelper  = ticket.helperId === user.id
  const isAdmin   = userCan(user, 'tickets.manage')
  const isOpen    = ticket.status === 'OPEN'
  const isAccepted = ticket.status === 'ACCEPTED'
  const isClosed   = ticket.status === 'COMPLETED' || ticket.status === 'CANCELLED'
  const canReply   = !isClosed && (isAdmin || isRaiser || isHelper)
  const canResolve = !isClosed && (isAdmin || isRaiser || isHelper)
  const canEdit    = !isClosed && isAdmin

  const statusHeadline =
    ticket.status === 'OPEN'      ? 'Waiting for a helper' :
    ticket.status === 'ACCEPTED'  ? 'In progress' :
    ticket.status === 'COMPLETED' ? 'Resolved' :
    ticket.status === 'CANCELLED' ? 'Cancelled' : ticket.status

  const showResolve = canResolve && !confirmResolve && !confirmAccept && !confirmComplete && (
    (isOpen && isRaiser && isAdmin) ||
    (isAccepted && !isRaiser && !isHelper && isAdmin)
  )
  const hasActions =
    (isOpen && !isRaiser && isAdmin) ||
    (isOpen && isRaiser) ||
    (isAccepted && (isRaiser || isHelper)) ||
    (isAccepted && !isRaiser && !isHelper && !isAdmin) ||
    showResolve || confirmResolve

  const sectionLabel = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'
  const primaryBtn   = 'w-full h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity'
  const secondaryBtn = 'flex-1 h-10 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors'

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-5xl mx-auto">
        <button type="button" onClick={() => router.push('/dashboard/tickets')} className="font-mono text-xs text-text-muted hover:text-text-primary mb-5 max-lg:mb-3 max-lg:min-h-10 flex items-center gap-1 transition-colors">
          ← Back to Tickets
        </button>

        <div className="grid gap-4 lg:gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto_1fr] items-start">

          {/* ── 1. The ticket itself ─────────────────────────────────── */}
          <section aria-labelledby="ticket-heading" className="min-w-0 bg-surface-raised border border-border-default border-l-[3px] border-l-accent rounded-card p-5 sm:p-6">
            {editing ? (
              <div className="space-y-3">
                <p className={sectionLabel}>Editing ticket</p>
                <h1 id="ticket-heading" className="sr-only">{ticket.title}</h1>
                <div>
                  <label htmlFor="ticket-edit-title" className={`block mb-1 ${sectionLabel}`}>Title</label>
                  <input
                    id="ticket-edit-title"
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full h-10 bg-background-primary border border-border-default rounded-card px-3 text-[15px] text-text-primary focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label htmlFor="ticket-edit-desc" className={`block mb-1 ${sectionLabel}`}>Description</label>
                  <textarea
                    id="ticket-edit-desc"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    rows={6}
                    className="w-full bg-background-primary border border-border-default rounded-card px-3 py-2 text-[15px] text-text-primary leading-relaxed focus:outline-none focus:border-accent resize-y"
                  />
                </div>
                {editError && <p role="alert" className="font-mono text-xs text-status-danger">{editError}</p>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditing(false)} disabled={savingEdit}
                    className="h-9 max-lg:h-10 px-4 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors disabled:opacity-50">
                    Cancel
                  </button>
                  <button type="button" onClick={() => void saveEdit()} disabled={savingEdit}
                    className="h-9 max-lg:h-10 px-4 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity">
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 mb-2">
                  <p className={sectionLabel}>Help ticket</p>
                  <div className="flex items-center gap-2 shrink-0">
                    {canEdit && (
                      <button type="button" onClick={startEdit}
                        className="h-7 max-lg:h-10 px-2.5 rounded-card border border-border-default font-mono text-[11px] text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors">
                        Edit
                      </button>
                    )}
                    <TicketStatusBadge status={ticket.status} />
                  </div>
                </div>
                <h1 id="ticket-heading" className="text-[18px] sm:text-xl font-semibold leading-snug text-text-primary break-words">{ticket.title}</h1>
                <p className="mt-1.5 text-[13px] text-text-secondary">
                  {isRaiser ? 'You raised this' : <>Raised by <span className="text-text-primary font-medium">{ticket.raisedByName}</span></>}
                  {' · '}<span className="tabular-nums">{fmt(ticket.createdAt)}</span>
                  {ticket.editedAt && <span className="text-text-muted italic"> · edited {fmt(ticket.editedAt)}</span>}
                </p>
                <p className="mt-4 text-[15px] leading-relaxed text-text-primary whitespace-pre-wrap break-words">{ticket.description}</p>
              </>
            )}
          </section>

          {/* ── 2. Status, people and actions ────────────────────────── */}
          <aside aria-labelledby="ticket-status-heading" className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-0 bg-surface-raised border border-border-default rounded-card">
            <div className="p-5">
              <p className={sectionLabel}>Status &amp; people</p>
              <h2 id="ticket-status-heading" className="mt-1 text-[16px] font-semibold text-text-primary">{statusHeadline}</h2>

              <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]">
                <dt className="text-text-muted">Raised by</dt>
                <dd className="text-text-primary break-words">{isRaiser ? 'You' : ticket.raisedByName}</dd>
                <dt className="text-text-muted">Project</dt>
                <dd className="text-text-primary break-words">{ticket.projectName}</dd>
                <dt className="text-text-muted">Helper</dt>
                <dd className={ticket.helperId ? 'text-text-primary break-words' : 'text-text-muted'}>
                  {ticket.helperId ? (isHelper ? 'You' : ticket.helperName) : 'Not assigned yet'}
                </dd>
                <dt className="text-text-muted">Raised</dt>
                <dd className="text-text-secondary tabular-nums">{fmt(ticket.createdAt)}</dd>
                {ticket.acceptedAt && (<>
                  <dt className="text-text-muted">Accepted</dt>
                  <dd className="text-text-secondary tabular-nums">{fmt(ticket.acceptedAt)}</dd>
                </>)}
                {ticket.completedAt && (<>
                  <dt className="text-text-muted">Resolved</dt>
                  <dd className="text-accent-ink font-medium tabular-nums">{fmt(ticket.completedAt)}</dd>
                </>)}
                {ticket.cancelledAt && (<>
                  <dt className="text-text-muted">Cancelled</dt>
                  <dd className="text-text-secondary tabular-nums">{fmt(ticket.cancelledAt)}</dd>
                </>)}
              </dl>
            </div>

            {/* Assign to teammate — admins only, while the ticket is open/in-progress */}
            {isAdmin && !isClosed && (
              <div className="border-t border-border-default p-5 bg-surface-highlight">
                <label htmlFor="ticket-assign-to" className={`block mb-2 ${sectionLabel}`}>
                  {ticket.helperId ? 'Reassign to teammate' : 'Assign to teammate'}
                </label>
                <div className="flex flex-col gap-2">
                  <select
                    id="ticket-assign-to"
                    value={assignTo}
                    onChange={(e) => setAssignTo(e.target.value)}
                    disabled={assigning}
                    className="w-full min-w-0 h-10 bg-background-primary border border-border-default rounded-card px-2 font-mono text-xs text-text-primary focus:outline-none focus:border-accent disabled:opacity-50"
                  >
                    <option value="">Select a teammate…</option>
                    {assignableUsers
                      .filter((u) => u.id !== ticket.raisedById)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}{u.id === ticket.helperId ? ' (current)' : ''}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void doAssign()}
                    disabled={!assignTo || assigning}
                    className="w-full h-10 bg-background-primary border border-border-strong rounded-card font-mono text-xs text-text-primary hover:bg-surface-raised disabled:opacity-50 transition-colors"
                  >
                    {assigning ? 'Assigning…' : 'Assign'}
                  </button>
                </div>
                {assignError && <p role="alert" className="font-mono text-xs text-status-danger mt-2">{assignError}</p>}
                <p className="text-xs text-text-secondary mt-2">
                  They&apos;ll be notified and sent a message about the assignment.
                </p>
              </div>
            )}

            {/* Actions */}
            {!isClosed && hasActions && (
              <div className="border-t border-border-default p-5 flex flex-col gap-3">
                {/* OPEN — only admins can accept/help (not the raiser, not employees) */}
                {isOpen && !isRaiser && isAdmin && !confirmAccept && (
                  <button type="button" onClick={() => setConfirmAccept(true)} className={primaryBtn}>
                    Yes, I Can Help
                  </button>
                )}
                {isOpen && !isRaiser && isAdmin && confirmAccept && (
                  <>
                    <p className="text-[13px] text-text-secondary">By accepting, you&apos;re committing to help with this ticket.</p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setConfirmAccept(false)} className={secondaryBtn}>Cancel</button>
                      <button type="button" onClick={() => void doAction('accept')} disabled={actionLoading} className={`flex-1 ${primaryBtn}`}>
                        {actionLoading ? 'Accepting...' : "Yes, I'll Help"}
                      </button>
                    </div>
                  </>
                )}

                {/* OPEN — raiser sees their ticket label + cancel */}
                {isOpen && isRaiser && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-text-secondary">This is your ticket. Waiting for someone to help.</span>
                    <button type="button" onClick={() => void doAction('cancel')} className="h-8 max-lg:h-10 px-3 shrink-0 rounded-card border border-border-default font-mono text-xs text-text-secondary hover:text-status-danger transition-colors">
                      Cancel Ticket
                    </button>
                  </div>
                )}

                {/* ACCEPTED — raiser or helper can complete */}
                {isAccepted && (isRaiser || isHelper) && !confirmComplete && (
                  <button type="button" onClick={() => setConfirmComplete(true)} className={primaryBtn}>
                    Mark as Completed
                  </button>
                )}
                {isAccepted && (isRaiser || isHelper) && confirmComplete && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmComplete(false)} className={secondaryBtn}>Cancel</button>
                    <button type="button" onClick={() => void doAction('complete')} disabled={actionLoading} className={`flex-1 ${primaryBtn}`}>
                      {actionLoading ? 'Completing...' : 'Yes, Mark Complete'}
                    </button>
                  </div>
                )}

                {/* ACCEPTED — third party, no actions */}
                {isAccepted && !isRaiser && !isHelper && !isAdmin && (
                  <p className="text-[13px] text-text-secondary">{ticket.helperName} is helping with this ticket.</p>
                )}

                {/* "Mark as Resolved" — shown to:
                     - admin raisers on an OPEN ticket (close without forcing accept flow)
                     - any admin viewing an ACCEPTED ticket who isn't already the raiser/helper
                       (the raiser/helper path uses the /complete endpoint above). */}
                {showResolve && (
                  <button type="button" onClick={() => setConfirmResolve(true)} className={primaryBtn}>
                    Mark as Resolved
                  </button>
                )}
                {confirmResolve && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmResolve(false)} className={secondaryBtn}>Cancel</button>
                    <button type="button" onClick={() => void doAction('resolve')} disabled={actionLoading} className={`flex-1 ${primaryBtn}`}>
                      {actionLoading ? 'Resolving...' : 'Yes, Mark Resolved'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* ── 3. Conversation ──────────────────────────────────────── */}
          <section aria-labelledby="ticket-replies-heading" className="min-w-0 lg:col-start-1 lg:row-start-2 bg-surface-raised border border-border-default rounded-card p-5 sm:p-6">
            <p className={sectionLabel}>Conversation</p>
            <h2 id="ticket-replies-heading" className="mt-1 text-[16px] font-semibold text-text-primary flex items-center gap-2">
              Replies
              {comments.length > 0 && (
                <span className="font-mono text-[11px] font-normal tabular-nums px-1.5 py-0.5 rounded bg-accent/15 text-accent-ink">{comments.length}</span>
              )}
            </h2>

            {comments.length === 0 ? (
              <p className="mt-3 text-[13px] text-text-secondary">
                No replies yet. {canReply ? 'Messages between the raiser and the helper will appear here.' : ''}
              </p>
            ) : (
              <ol className="mt-4 flex flex-col gap-3">
                {comments.map((c) => {
                  const isAuthorAdmin = c.authorRole === 'ADMIN' || c.authorRole === 'SUPER_ADMIN'
                  const byRaiser = c.authorId === ticket.raisedById
                  return (
                    <li
                      key={c.id}
                      className={byRaiser
                        ? 'sm:ml-10 bg-background-tertiary rounded-card px-4 py-3'
                        : 'border border-border-default bg-surface-highlight rounded-card px-4 py-3'}
                    >
                      <div className="flex items-center gap-2 mb-1.5 min-w-0">
                        <span className="text-[13px] font-semibold text-text-primary min-w-0 truncate">
                          {c.authorId === user.id ? 'You' : c.authorName}
                        </span>
                        {byRaiser ? (
                          <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-text-muted shrink-0">Raiser</span>
                        ) : isAuthorAdmin && (
                          <span className="font-mono text-[11px] uppercase tracking-[0.1em] px-1.5 rounded bg-accent/15 text-accent-ink shrink-0">Admin</span>
                        )}
                        <span className="font-mono text-[11px] text-text-muted ml-auto shrink-0 tabular-nums">
                          {fmt(c.createdAt)}
                        </span>
                      </div>
                      <p className={`whitespace-pre-wrap break-words leading-relaxed ${byRaiser ? 'text-[14px] text-text-secondary' : 'text-[15px] text-text-primary'}`}>
                        {c.body}
                      </p>
                    </li>
                  )
                })}
              </ol>
            )}

            {canReply ? (
              <div className="mt-5 pt-5 border-t border-border-default flex flex-col gap-2">
                <label htmlFor="ticket-reply" className={sectionLabel}>Your reply</label>
                <textarea
                  id="ticket-reply"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={isRaiser ? 'Add more context or reply…' : 'Write a reply to the user…'}
                  className="w-full bg-background-primary border border-border-default rounded-card px-3 py-2 text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent resize-y"
                />
                {replyError && (
                  <p role="alert" className="font-mono text-xs text-status-danger">{replyError}</p>
                )}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void postReply()}
                    disabled={posting || reply.trim().length === 0}
                    className="h-9 max-lg:h-10 px-4 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    {posting ? 'Posting…' : 'Post Reply'}
                  </button>
                </div>
              </div>
            ) : (
              isClosed && (
                <p className="mt-4 pt-4 border-t border-border-default text-[13px] text-text-secondary">
                  This ticket is closed. Replies are disabled.
                </p>
              )
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
