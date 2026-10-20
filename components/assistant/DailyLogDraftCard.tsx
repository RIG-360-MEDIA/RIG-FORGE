'use client'

import { useEffect, useState } from 'react'

interface Draft {
  id: string
  draftSummary: string
  draftNotes: string | null
  status: 'PENDING' | 'APPROVED' | 'DISMISSED'
}

export default function DailyLogDraftCard() {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editedSummary, setEditedSummary] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/assistant/daily-log-draft', { credentials: 'include' })
        if (!res.ok) return
        const json = (await res.json()) as { data?: { draft: Draft | null } }
        if (json.data?.draft) {
          setDraft(json.data.draft)
          setEditedSummary(json.data.draft.draftSummary)
        }
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  async function send(action: 'approve' | 'dismiss', payload?: { editedSummary?: string }) {
    if (!draft) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/assistant/daily-log-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ draftId: draft.id, action, ...payload }),
      })
      const json = (await res.json()) as { data?: unknown; error?: string }
      if (!res.ok) {
        setError(json.error ?? 'Something went wrong.')
        return
      }
      setHidden(true)
    } catch {
      setError('Network error.')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading || !draft || draft.status !== 'PENDING' || hidden) return null

  return (
    <div className="bg-surface-raised border border-border-default rounded-2xl p-5 mb-6">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Daily log</p>
          <h3 className="mt-1 text-base font-semibold text-text-primary">
            Drafted by Forgie
          </h3>
          <p className="text-xs text-text-muted mt-0.5">Based on what you did today. Tap to approve or edit.</p>
        </div>
        <span className="shrink-0 font-mono text-[11px] tracking-[0.14em] px-1.5 py-0.5 rounded bg-accent/15 text-accent-ink">DRAFT</span>
      </div>

      {editing ? (
        <textarea
          value={editedSummary}
          onChange={(e) => setEditedSummary(e.target.value)}
          rows={4}
          maxLength={2000}
          aria-label="Daily log summary"
          className="w-full bg-surface-highlight border border-border-default rounded-xl px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-border-strong resize-none"
        />
      ) : (
        <p className="text-[15px] text-text-primary leading-relaxed whitespace-pre-wrap">
          {draft.draftSummary}
        </p>
      )}

      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-2">{error}</p>}

      <div className="flex gap-2 mt-4">
        <button
          type="button"
          onClick={() =>
            void send('approve', editing ? { editedSummary: editedSummary.trim() } : undefined)
          }
          disabled={submitting || (editing && editedSummary.trim().length === 0)}
          className="flex-1 h-9 max-lg:h-10 bg-[#1A1A1A] text-white text-sm font-medium rounded-lg hover:bg-[#333] dark:bg-[#EDEDEA] dark:text-[#1A1A1A] dark:hover:bg-white disabled:opacity-50 transition-colors"
        >
          {submitting ? '...' : editing ? 'Save & submit' : 'Looks good — submit'}
        </button>
        <button
          type="button"
          onClick={() => setEditing((e) => !e)}
          disabled={submitting}
          className="px-4 h-9 max-lg:h-10 bg-surface-raised border border-border-default text-sm text-text-secondary hover:text-text-primary rounded-lg transition-colors disabled:opacity-50"
        >
          {editing ? 'Cancel edit' : 'Edit'}
        </button>
        <button
          type="button"
          onClick={() => void send('dismiss')}
          disabled={submitting}
          className="px-4 h-9 max-lg:h-10 text-sm text-text-muted hover:text-text-secondary transition-colors disabled:opacity-50"
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
