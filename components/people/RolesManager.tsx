'use client'

import { useEffect, useState, useCallback, useRef } from 'react'

import { Check, X } from 'lucide-react'

import { useToast } from '@/components/ui/Toast'
import { capabilityGroups } from '@/lib/permissions'
import type { ApiResponse } from '@/lib/types'

interface CustomRole {
  id: string
  name: string
  baseRole: 'ADMIN' | 'EMPLOYEE'
  permissions: string[]
  isExternal?: boolean
  userCount?: number
}

interface RolesManagerProps {
  open: boolean
  onClose: () => void
  /** Notifies parent when roles change so member panels can refresh their list. */
  onRolesChanged?: () => void
}

const GROUPS = capabilityGroups()

export default function RolesManager({ open, onClose, onRolesChanged }: RolesManagerProps) {
  const { addToast } = useToast()
  const [roles, setRoles] = useState<CustomRole[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  // Editor state (create or edit)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [baseRole, setBaseRole] = useState<'ADMIN' | 'EMPLOYEE'>('EMPLOYEE')
  const [perms, setPerms] = useState<Set<string>>(new Set())
  const [isExternal, setIsExternal] = useState(false)

  const resetEditor = () => { setEditingId(null); setName(''); setBaseRole('EMPLOYEE'); setPerms(new Set()); setIsExternal(false) }

  const fetchRoles = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/roles', { credentials: 'include' })
      const json = await res.json() as ApiResponse<CustomRole[]>
      if (res.ok && json.data) setRoles(json.data)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (open) { void fetchRoles(); resetEditor() } }, [open, fetchRoles])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    if (open) document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Move focus into the dialog on open and hand it back to the opener on close.
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeBtnRef.current?.focus()
    return () => { if (opener && document.contains(opener)) opener.focus() }
  }, [open])

  const togglePerm = (key: string) => {
    setPerms((prev) => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  const startEdit = (r: CustomRole) => {
    setEditingId(r.id)
    setName(r.name)
    setBaseRole(r.baseRole)
    setPerms(new Set(r.permissions))
    setIsExternal(r.isExternal === true)
  }

  const handleSave = async () => {
    if (name.trim().length < 2) { addToast('error', 'Role name must be at least 2 characters'); return }
    setSaving(true)
    try {
      const payload = { name: name.trim(), baseRole, permissions: [...perms], isExternal }
      const res = await fetch(editingId ? `/api/admin/roles/${editingId}` : '/api/admin/roles', {
        method: editingId ? 'PATCH' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json() as ApiResponse<CustomRole>
      if (!res.ok || json.error) { addToast('error', json.error ?? 'Failed to save role'); return }
      addToast('success', editingId ? 'Role updated' : `Role "${payload.name}" created`)
      resetEditor()
      await fetchRoles()
      onRolesChanged?.()
    } catch {
      addToast('error', 'Network error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (r: CustomRole) => {
    if (!confirm(`Delete role "${r.name}"? ${r.userCount ? `${r.userCount} member(s) will be unassigned.` : ''}`)) return
    try {
      const res = await fetch(`/api/admin/roles/${r.id}`, { method: 'DELETE', credentials: 'include' })
      const json = await res.json() as ApiResponse<{ id: string }>
      if (!res.ok || json.error) { addToast('error', json.error ?? 'Failed to delete'); return }
      addToast('success', `Role "${r.name}" deleted`)
      if (editingId === r.id) resetEditor()
      await fetchRoles()
      onRolesChanged?.()
    } catch {
      addToast('error', 'Network error')
    }
  }

  if (!open) return null

  const editingRole = editingId ? roles.find((r) => r.id === editingId) : null

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby="roles-manager-title"
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-background-primary border border-border-default rounded-card shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-border-default sticky top-0 bg-surface-raised z-10">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">People</p>
            <h2 id="roles-manager-title" className="mt-0.5 font-sans text-lg font-semibold text-text-primary">Roles &amp; permissions</h2>
          </div>
          <button ref={closeBtnRef} type="button" onClick={onClose} className="inline-flex h-10 w-10 -mr-2 items-center justify-center rounded-full text-text-secondary hover:text-text-primary hover:bg-background-tertiary transition-colors" aria-label="Close roles and permissions">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-5 space-y-4">
          {/* ── Existing roles ─────────────────────────────────── */}
          <section aria-labelledby="roles-existing-title" className="bg-surface-raised border border-border-default rounded-card shadow-sm">
            <header className="px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Custom roles</p>
              <h3 id="roles-existing-title" className="mt-0.5 font-sans text-base font-semibold text-text-primary">
                Existing roles{roles.length > 0 && <span className="ml-1.5 tabular-nums text-text-secondary">({roles.length})</span>}
              </h3>
            </header>
            <div className="px-4 sm:px-5 py-3">
              {loading && roles.length === 0 ? (
                <div className="space-y-2 py-1" aria-busy="true">
                  <div className="shimmer h-12" />
                  <div className="shimmer h-12" />
                </div>
              ) : roles.length === 0 ? (
                <p className="py-1 font-sans text-sm text-text-secondary">No custom roles yet. Create one below to grant a specific set of permissions.</p>
              ) : (
                <ul className="divide-y divide-border-default">
                  {roles.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="font-sans text-sm font-semibold text-text-primary truncate">{r.name}</span>
                          <span className="font-mono text-[11px] tracking-widest uppercase border border-border-strong px-1.5 py-0.5 text-text-secondary">
                            {r.baseRole}
                          </span>
                          {r.isExternal && (
                            <span className="font-mono text-[11px] tracking-widest uppercase border border-border-strong px-1.5 py-0.5 text-text-secondary">
                              External
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 font-sans text-xs text-text-secondary">
                          <span className="tabular-nums">{r.permissions.length}</span> permission{r.permissions.length === 1 ? '' : 's'}
                          {r.userCount ? <> · <span className="tabular-nums">{r.userCount}</span> member{r.userCount === 1 ? '' : 's'}</> : ''}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button type="button" onClick={() => startEdit(r)} aria-label={`Edit role ${r.name}`}
                          className="h-8 max-lg:h-10 px-3 rounded-card font-mono text-[11px] tracking-widest text-text-primary border border-border-strong hover:border-accent hover:text-accent-ink transition-colors">EDIT</button>
                        <button type="button" onClick={() => void handleDelete(r)} aria-label={`Delete role ${r.name}`}
                          className="h-8 max-lg:h-10 px-3 rounded-card font-mono text-[11px] tracking-widest text-status-danger border border-status-danger/50 hover:bg-status-danger/10 transition-colors">DELETE</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* ── Editor ─────────────────────────────────────────── */}
          <section aria-labelledby="roles-editor-title" className={`bg-surface-raised border border-border-default rounded-card shadow-sm ${editingId ? 'border-l-[3px] border-l-accent' : ''}`}>
            <header className="px-4 sm:px-5 pt-4 pb-3 border-b border-border-default">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">{editingId ? 'Editing' : 'New role'}</p>
              <h3 id="roles-editor-title" className="mt-0.5 font-sans text-base font-semibold text-text-primary break-words">
                {editingId ? `Edit ${editingRole?.name ?? 'role'}` : 'Create a role'}
              </h3>
            </header>

            <div className="px-4 sm:px-5 py-4 space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px]">
                  <label htmlFor="roles-manager-name" className="block mb-1 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Role name</label>
                  <input id="roles-manager-name" type="text" placeholder="e.g. Manager" value={name} onChange={(e) => setName(e.target.value)}
                    className="w-full h-9 max-lg:h-10 rounded-card border border-border-strong bg-surface-raised px-3 font-sans text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent" />
                </div>
                <div role="group" aria-labelledby="roles-manager-base-label">
                  <p id="roles-manager-base-label" className="mb-1 font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Base role</p>
                  <div className="flex gap-2">
                    {(['EMPLOYEE', 'ADMIN'] as const).map((b) => (
                      <button key={b} type="button" onClick={() => setBaseRole(b)} aria-pressed={baseRole === b}
                        className={`h-9 max-lg:h-10 px-3 rounded-card font-mono text-[11px] tracking-widest border transition-colors ${
                          baseRole === b ? 'border-accent bg-accent text-accent-on' : 'border-border-strong text-text-secondary hover:border-accent hover:text-accent-ink'
                        }`}>{b}</button>
                    ))}
                  </div>
                </div>
              </div>
              <p className="font-sans text-xs text-text-secondary leading-relaxed">
                A new role starts with standard employee access and no extra permissions. Toggle on
                exactly the capabilities this role should add. Base role sets the fallback access level.
              </p>

              {/* External / client role toggle */}
              <button
                type="button"
                onClick={() => setIsExternal((v) => !v)}
                aria-pressed={isExternal}
                className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  isExternal ? 'border-accent bg-accent/10' : 'border-border-default bg-surface-highlight hover:border-accent'
                }`}
              >
                <span>
                  <span className="block font-sans text-sm font-medium text-text-primary">External / client role</span>
                  <span className="block font-sans text-xs text-text-secondary leading-relaxed mt-0.5">
                    Users see ONLY the projects an admin adds them to: no other projects, and none of the
                    rest of the app (team, tickets, reports, chat, dashboard).
                  </span>
                </span>
                <span className={`shrink-0 font-mono text-[11px] tracking-widest px-2 py-1 rounded border ${
                  isExternal ? 'border-accent bg-accent text-accent-on' : 'border-border-strong text-text-secondary'
                }`}>
                  {isExternal ? 'ON' : 'OFF'}
                </span>
              </button>

              {/* Permission toggles grouped */}
              <div className="space-y-4">
                <p className="font-sans text-sm font-semibold text-text-primary">
                  Permissions <span className="font-normal tabular-nums text-text-secondary">({perms.size} selected)</span>
                </p>
                {GROUPS.map(({ group, items }) => (
                  <div key={group}>
                    <p className="font-mono text-[11px] text-text-muted tracking-[0.14em] uppercase mb-2">{group}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {items.map((cap) => {
                        const on = perms.has(cap.key)
                        return (
                          <button key={cap.key} type="button" onClick={() => togglePerm(cap.key)} aria-pressed={on}
                            className={`text-left flex items-start gap-2.5 rounded-lg p-2.5 border transition-colors ${
                              on ? 'border-accent bg-accent/10' : 'border-border-default hover:border-accent/50'
                            }`}>
                            <span aria-hidden="true" className={`mt-0.5 w-4 h-4 shrink-0 rounded border flex items-center justify-center ${
                              on ? 'border-accent bg-accent text-accent-on' : 'border-border-strong text-transparent'
                            }`}><Check className="h-3 w-3" /></span>
                            <span className="min-w-0">
                              <span className="block font-sans text-sm text-text-primary">{cap.label}</span>
                              {cap.hint && <span className="block font-sans text-xs text-text-secondary leading-snug mt-0.5">{cap.hint}</span>}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 pt-2 border-t border-border-default">
                {editingId && (
                  <button type="button" onClick={resetEditor}
                    className="mt-3 h-10 px-4 rounded-card font-mono text-xs tracking-widest border border-border-strong text-text-secondary hover:text-text-primary transition-colors">CANCEL</button>
                )}
                <button type="button" onClick={() => void handleSave()} disabled={saving}
                  className="mt-3 flex-1 h-10 rounded-card font-mono text-xs tracking-widest bg-accent text-accent-on hover:bg-accent-hover transition-colors disabled:opacity-40">
                  {saving ? 'SAVING...' : editingId ? 'SAVE CHANGES' : 'CREATE ROLE'}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
