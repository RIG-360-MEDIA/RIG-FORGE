'use client'

import { useState, useEffect, useRef } from 'react'

interface Project { id: string; name: string; status: string }
interface ApproveUserModalProps {
  userId: string
  userName: string
  onClose: () => void
  onApproved: () => void
}

export default function ApproveUserModal({ userId, userName, onClose, onApproved }: ApproveUserModalProps) {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingProjects, setLoadingProjects] = useState(true)
  const [error, setError] = useState('')
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Escape closes; focus moves into the dialog and returns to the opener on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeBtnRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [])

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('/api/projects', { credentials: 'include' })
        const json = await res.json() as { data: { items?: Project[]; projects?: Project[] } | null }
        const list = json.data ? (Array.isArray(json.data) ? json.data : (json.data.items ?? json.data.projects ?? [])) : []
        setProjects((list as Project[]).filter((p) => p.status === 'ACTIVE'))
      } finally {
        setLoadingProjects(false)
      }
    }
    void load()
  }, [])

  function toggle(id: string) {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
  }

  async function handleApprove() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/onboarding/approve/${userId}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectIds: selectedIds }),
      })
      if (res.ok) { onApproved(); return }
      const json = await res.json().catch(() => null) as { error?: string | null } | null
      setError(json?.error ?? 'Failed to approve user')
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="approve-user-title" className="bg-surface-raised border border-border-default rounded-card w-full max-w-md max-h-full overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Onboarding</p>
            <h2 id="approve-user-title" className="mt-0.5 break-words font-sans text-lg font-semibold text-text-primary">Approve {userName}</h2>
          </div>
          <button ref={closeBtnRef} type="button" onClick={onClose} aria-label="Close" className="inline-flex h-10 w-10 -my-3 -mr-3 shrink-0 items-center justify-center text-text-muted hover:text-text-primary font-mono text-lg">×</button>
        </div>

        <div className="mb-4" role="group" aria-labelledby="approve-user-projects-label">
          <p id="approve-user-projects-label" className="font-mono text-xs text-text-muted uppercase tracking-widest block mb-2">Assign to Projects (optional)</p>
          {loadingProjects ? (
            <p className="font-mono text-xs text-text-muted">Loading projects...</p>
          ) : projects.length === 0 ? (
            <p className="font-mono text-xs text-text-muted">No active projects available.</p>
          ) : (
            <div className="max-h-48 overflow-y-auto border border-border-default rounded-card">
              {projects.map((p) => (
                <label key={p.id} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-surface-highlight border-b border-border-default last:border-b-0">
                  <input type="checkbox" checked={selectedIds.includes(p.id)} onChange={() => toggle(p.id)} className="accent-accent" />
                  <span className="font-sans text-sm text-text-primary">{p.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <p className="font-sans text-xs text-text-secondary mb-4">You can change project assignments later from inside each project.</p>

        {error && <p role="alert" className="font-mono text-xs text-status-danger mb-4">{error}</p>}

        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 h-10 bg-background-tertiary border border-border-default rounded-card font-mono text-xs text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
          <button type="button" onClick={() => void handleApprove()} disabled={loading} className="flex-1 h-10 bg-accent text-accent-on font-mono text-xs rounded-card hover:opacity-90 disabled:opacity-50 transition-opacity">
            {loading ? 'Approving...' : 'Approve & Welcome'}
          </button>
        </div>
      </div>
    </div>
  )
}
