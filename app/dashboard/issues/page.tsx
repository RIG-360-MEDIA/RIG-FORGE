'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Image as ImageIcon, RefreshCw, X } from 'lucide-react'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface IssueItem {
  id: string
  title: string
  description: string
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED'
  pageUrl: string | null
  imageUrl: string | null
  userAgent: string | null
  createdAt: string
  reporter: { id: string; name: string; email: string; avatarUrl: string | null }
}

const STATUSES: IssueItem['status'][] = ['OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED']

const STATUS_LABEL: Record<IssueItem['status'], string> = {
  OPEN: 'Open',
  IN_REVIEW: 'In review',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
}

const STATUS_CLASS: Record<IssueItem['status'], string> = {
  OPEN: 'border-accent/50 bg-accent/10 text-accent-ink',
  IN_REVIEW: 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  RESOLVED: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  CLOSED: 'border-border-default bg-background-tertiary text-text-secondary',
}

const SECTION_LABEL = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'
const FIELD = 'w-full bg-background-primary border border-border-default rounded-card px-3 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent'

function fmt(d: string): string {
  return new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function initials(name: string): string {
  return name.split(' ').slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')
}

export default function IssuesPage() {
  const [items, setItems] = useState<IssueItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/issues', { credentials: 'include' })
      const json = (await res.json()) as { data: { items: IssueItem[] } | null; error: string | null }
      if (!res.ok || !json.data) { setError(json.error ?? 'Failed to load issues'); return }
      setItems(json.data.items)
      setError('')
    } catch {
      setError('Network error')
    } finally {
      setLoading(false)
      setLoaded(true)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const counts = STATUSES
    .map((s) => ({ s, n: items.filter((i) => i.status === s).length }))
    .filter((c) => c.n > 0)

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex items-end justify-between gap-3 mb-5">
        <div className="min-w-0">
          <p className={`${SECTION_LABEL} mb-1`}>Issue log</p>
          <h1 className="type-h3 font-semibold text-text-primary">Issues</h1>
          <p className="text-[13px] text-text-secondary mt-1">Bugs and requests anyone on the team can raise, edit and track.</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="shrink-0 h-8 max-lg:h-10 px-3 inline-flex items-center gap-1.5 rounded-card border border-border-default bg-surface-raised font-mono text-xs text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors disabled:opacity-60"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          {loading && loaded ? 'Refreshing' : 'Refresh'}
        </button>
      </div>

      <NewIssue onCreated={load} />

      <section aria-labelledby="issues-list-heading" className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
          <h2 id="issues-list-heading" className={SECTION_LABEL}>
            All issues{loaded && !error && <> · <span className="tabular-nums text-text-secondary">{items.length}</span></>}
          </h2>
          {counts.length > 0 && (
            <p className="font-mono text-xs text-text-secondary tabular-nums">
              {counts.map((c, i) => (
                <span key={c.s}>{i > 0 && ' · '}{c.n} {STATUS_LABEL[c.s].toLowerCase()}</span>
              ))}
            </p>
          )}
        </div>

        {!loaded ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <span className="sr-only">Loading issues</span>
            {[1, 2, 3].map((i) => <div key={i} className="shimmer h-44 rounded-card" />)}
          </div>
        ) : error ? (
          <div role="alert" className="bg-surface-raised border border-border-default rounded-card p-6 text-center">
            <p className="text-[13px] text-text-primary mb-1">Could not load issues ({error}).</p>
            <p className="text-[13px] text-text-secondary">Use Refresh to try again.</p>
          </div>
        ) : items.length === 0 ? (
          <div className="bg-surface-raised border border-border-default rounded-card p-6 text-center">
            <p className="text-[13px] text-text-secondary">No issues yet. Anything you raise above will appear here for the whole team.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {items.map((it) => <IssueCard key={it.id} issue={it} onChanged={load} />)}
          </div>
        )}
      </section>
    </div>
  )
}

// ─── New issue (collapsible, open to everyone) ────────────────────────────────

function NewIssue({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [image, setImage] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!image) { setPreview(null); return }
    const url = URL.createObjectURL(image)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [image])

  function pickImage(f: File | null) {
    setError('')
    if (!f) { setImage(null); return }
    if (!f.type.startsWith('image/')) { setError('Attachment must be an image'); return }
    if (f.size > MAX_IMAGE_BYTES) { setError('Image must be under 5MB'); return }
    setImage(f)
  }

  function clearImage() {
    setImage(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function reset() {
    setTitle(''); setDescription(''); setImage(null); setError('')
    if (fileRef.current) fileRef.current.value = ''
  }

  async function submit() {
    if (loading) return
    setError('')
    if (title.trim().length < 5) { setError('Title must be at least 5 characters'); return }
    if (description.trim().length < 15) { setError('Please add a bit more detail (min 15 characters)'); return }
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('title', title.trim())
      fd.append('description', description.trim())
      fd.append('pageUrl', typeof window !== 'undefined' ? document.referrer : '')
      if (image) fd.append('image', image)
      const res = await fetch('/api/issues', { method: 'POST', credentials: 'include', body: fd })
      const json = (await res.json()) as { error: string | null }
      if (!res.ok) { setError(json.error ?? 'Failed to submit'); return }
      reset(); setOpen(false); onCreated()
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full h-11 bg-accent text-accent-on font-mono text-xs tracking-widest uppercase rounded-card hover:opacity-90 transition-opacity"
      >
        + Raise an Issue
      </button>
    )
  }

  return (
    <section aria-labelledby="new-issue-heading" className="bg-surface-raised border border-border-default border-l-[3px] border-l-accent rounded-card p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={SECTION_LABEL}>New issue</p>
          <h2 id="new-issue-heading" className="mt-1 text-[16px] font-semibold text-text-primary">Raise an issue</h2>
        </div>
        <button type="button" onClick={() => { reset(); setOpen(false) }} aria-label="Close new issue form" className="w-10 h-10 -my-2 -mr-2 inline-flex items-center justify-center rounded-card text-text-muted hover:text-text-primary transition-colors">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div>
        <label htmlFor="new-issue-title" className={`block mb-1 ${SECTION_LABEL}`}>Title</label>
        <input
          id="new-issue-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={150}
          autoFocus
          placeholder="Short summary"
          className={`${FIELD} h-10`}
        />
      </div>

      <div>
        <label htmlFor="new-issue-desc" className={`block mb-1 ${SECTION_LABEL}`}>What happened</label>
        <textarea
          id="new-issue-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={5}
          maxLength={4000}
          placeholder="What happened? What did you expect? Which project or page?"
          className={`${FIELD} py-2 leading-relaxed resize-y`}
        />
      </div>

      <div>
        <label htmlFor="new-issue-image" className={`block mb-1 ${SECTION_LABEL}`}>Screenshot <span className="normal-case tracking-normal">(optional, under 5MB)</span></label>
        <input
          id="new-issue-image"
          ref={fileRef}
          type="file"
          accept="image/*"
          onChange={(e) => pickImage(e.target.files?.[0] ?? null)}
          className="block w-full font-mono text-xs text-text-secondary file:mr-3 file:h-10 file:px-3 file:rounded-card file:border file:border-border-default file:bg-background-tertiary file:font-mono file:text-xs file:text-text-primary hover:file:bg-surface-highlight file:transition-colors"
        />
        {preview && (
          <div className="mt-3 flex flex-col items-start gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Preview of the attached screenshot" className="max-h-40 rounded-card border border-border-default" />
            <button type="button" onClick={clearImage} className="h-8 max-lg:h-10 px-2.5 rounded-card border border-border-default font-mono text-[11px] text-text-secondary hover:text-text-primary transition-colors">
              Remove
            </button>
          </div>
        )}
      </div>

      {error && <p role="alert" className="font-mono text-xs text-status-danger">{error}</p>}
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={() => { reset(); setOpen(false) }} className="flex-1 h-10 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
        <button type="button" onClick={() => void submit()} disabled={loading} className="flex-1 h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity">
          {loading ? 'Submitting…' : 'Submit issue'}
        </button>
      </div>
    </section>
  )
}

// ─── Issue card (view + edit, open to everyone) ───────────────────────────────

function IssueCard({ issue, onChanged }: { issue: IssueItem; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(issue.title)
  const [description, setDescription] = useState(issue.description)
  const [saving, setSaving] = useState(false)
  const [statusSaving, setStatusSaving] = useState(false)
  const [error, setError] = useState('')

  async function patch(payload: Record<string, unknown>): Promise<boolean> {
    const res = await fetch(`/api/issues/${issue.id}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => null)
    return !!res && res.ok
  }

  async function saveEdit() {
    if (saving) return
    setError('')
    if (title.trim().length < 5) { setError('Title must be at least 5 characters'); return }
    if (description.trim().length < 5) { setError('Description must be at least 5 characters'); return }
    setSaving(true)
    const ok = await patch({ title: title.trim(), description: description.trim() })
    setSaving(false)
    if (!ok) { setError('Failed to save'); return }
    setEditing(false); onChanged()
  }

  async function changeStatus(status: IssueItem['status']) {
    setError('')
    setStatusSaving(true)
    const ok = await patch({ status })
    setStatusSaving(false)
    if (ok) onChanged()
    else setError('Could not update the status. Please try again.')
  }

  const titleId = `issue-title-${issue.id}`

  return (
    <article aria-labelledby={titleId} className="bg-surface-raised border border-border-default rounded-card">
      {editing ? (
        <div className="p-4 sm:p-5 flex flex-col gap-3">
          <p className={SECTION_LABEL} id={titleId}>Editing issue</p>
          <div>
            <label htmlFor={`issue-edit-title-${issue.id}`} className={`block mb-1 ${SECTION_LABEL}`}>Title</label>
            <input
              id={`issue-edit-title-${issue.id}`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={150}
              className={`${FIELD} h-10`}
            />
          </div>
          <div>
            <label htmlFor={`issue-edit-desc-${issue.id}`} className={`block mb-1 ${SECTION_LABEL}`}>Description</label>
            <textarea
              id={`issue-edit-desc-${issue.id}`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              maxLength={4000}
              className={`${FIELD} py-2 leading-relaxed resize-y`}
            />
          </div>
          {error && <p role="alert" className="font-mono text-xs text-status-danger">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => { setTitle(issue.title); setDescription(issue.description); setEditing(false); setError('') }} className="flex-1 h-9 max-lg:h-10 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
            <button type="button" onClick={() => void saveEdit()} disabled={saving} className="flex-1 h-9 max-lg:h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <h3 id={titleId} className="min-w-0 text-[16px] font-semibold leading-snug text-text-primary break-words">{issue.title}</h3>
              <span className={`shrink-0 mt-0.5 font-mono text-[11px] tracking-[0.1em] uppercase whitespace-nowrap border px-2 py-0.5 rounded ${STATUS_CLASS[issue.status]}`}>
                {STATUS_LABEL[issue.status]}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1.5 min-w-0">
              <span className="w-5 h-5 rounded-full bg-accent/20 flex items-center justify-center text-[9px] font-bold text-accent-ink shrink-0" aria-hidden="true">{initials(issue.reporter.name)}</span>
              <p className="text-xs text-text-secondary truncate">
                {issue.reporter.name} <span className="text-text-muted">· <span className="tabular-nums">{fmt(issue.createdAt)}</span></span>
              </p>
            </div>

            <p className="text-[14px] text-text-primary whitespace-pre-wrap mt-3 leading-relaxed break-words">{issue.description}</p>

            {(issue.pageUrl || issue.imageUrl) && (
              <div className="mt-4 rounded-card bg-surface-highlight border border-border-default px-3 py-2.5 flex flex-col gap-2">
                {issue.pageUrl && (
                  <p className="text-xs text-text-secondary break-all">
                    <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-text-muted mr-2">Page</span>{issue.pageUrl}
                  </p>
                )}
                {issue.imageUrl && (
                  <a href={issue.imageUrl} target="_blank" rel="noopener noreferrer" className="group inline-flex flex-col items-start gap-1 self-start">
                    <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-text-muted inline-flex items-center gap-1">
                      <ImageIcon className="w-3 h-3" aria-hidden="true" /> Screenshot
                    </span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={issue.imageUrl} alt={`Screenshot attached to "${issue.title}" (opens full size in a new tab)`} className="max-h-40 rounded-card border border-border-default group-hover:border-accent/50 transition-colors" />
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border-default px-4 sm:px-5 py-3">
            <label htmlFor={`issue-status-${issue.id}`} className="font-mono text-[11px] text-text-muted uppercase tracking-[0.14em]">Status</label>
            <select
              id={`issue-status-${issue.id}`}
              value={issue.status}
              disabled={statusSaving}
              onChange={(e) => void changeStatus(e.target.value as IssueItem['status'])}
              className="h-8 max-lg:h-10 bg-background-primary border border-border-default rounded-card px-2 font-mono text-xs text-text-primary focus:outline-none focus:border-accent disabled:opacity-60"
            >
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
            {statusSaving && <span className="font-mono text-[11px] text-text-muted" aria-live="polite">Saving…</span>}
            <button type="button" onClick={() => { setError(''); setEditing(true) }} className="ml-auto h-8 max-lg:h-10 px-3 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">Edit</button>
          </div>
          {error && <p role="alert" className="font-mono text-xs text-status-danger px-4 sm:px-5 pb-3">{error}</p>}
        </>
      )}
    </article>
  )
}
