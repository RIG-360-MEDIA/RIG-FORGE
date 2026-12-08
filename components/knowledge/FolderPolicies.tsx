'use client'

import { useCallback, useEffect, useState } from 'react'

import { Empty, Field, Notice, SectionTitle, Shimmer, api, btn, inputCls } from './ui'

interface Policy {
  id: string; server: string | null; pathPrefix: string; allowRoles: string[]; allowUserIds: string[]
  denyRoles: string[]; denyUserIds: string[]; note: string | null; isActive: boolean; version: number; updatedAt: string
}
interface Data {
  policies: Policy[]
  roles: Array<{ key: string; label: string }>
  users: Array<{ id: string; name: string; email: string; role: string }>
  tableMissing: boolean
}

const EMPTY = { server: '', pathPrefix: '', allowRoles: [] as string[], allowUserIds: [] as string[], denyRoles: [] as string[], denyUserIds: [] as string[], note: '', isActive: true }
type Form = typeof EMPTY

function Chooser({ label, options, value, onChange }: { label: string; options: Array<{ key: string; label: string }>; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Field label={label}>
      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
        {options.map((o) => {
          const on = value.includes(o.key)
          return (
            <button key={o.key} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.key) : [...value, o.key])}
              className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${on ? 'border-text-primary bg-text-primary text-background-primary' : 'border-border-default text-text-secondary hover:text-text-primary'}`}>
              {o.label}
            </button>
          )
        })}
      </div>
    </Field>
  )
}

/** Folder access policies for the NAS (gap A4; decision D-8 pending). */
export default function FolderPolicies() {
  const [data, setData] = useState<Data | null>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  const [editing, setEditing] = useState<Policy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await api<Data>('/api/admin/folder-policies')
    if (r.error) { setError(r.error); return }
    setData(r.data)
  }, [])
  useEffect(() => { void load() }, [load])

  const userOptions = (data?.users ?? []).map((u) => ({ key: u.id, label: u.name }))
  const nameOf = (keys: string[], opts: Array<{ key: string; label: string }>) => keys.map((k) => opts.find((o) => o.key === k)?.label ?? k).join(', ')

  async function save() {
    setBusy(true); setError(null); setOk(null)
    const body = { ...form, server: form.server || null }
    const r = editing
      ? await api(`/api/admin/folder-policies/${editing.id}`, { method: 'PATCH', json: { ...body, version: editing.version } })
      : await api('/api/admin/folder-policies', { method: 'POST', json: body })
    setBusy(false)
    if (r.error) { setError(r.error); return }
    setOk(editing ? 'Policy saved. It applies within a minute.' : 'Policy added. It applies within a minute.')
    setForm(EMPTY); setEditing(null)
    void load()
  }

  async function remove(p: Policy) {
    if (!window.confirm(`Remove the policy on ${p.pathPrefix}? The folder becomes open to the whole company again.`)) return
    const r = await api(`/api/admin/folder-policies/${p.id}?version=${p.version}`, { method: 'DELETE' })
    if (r.error) { setError(r.error); return }
    setOk('Policy removed.')
    void load()
  }

  if (!data) return error ? <Notice tone="error">{error}</Notice> : <Shimmer rows={4} />
  const roles = data.roles

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-2 min-w-0">
        <SectionTitle>Policies ({data.policies.length})</SectionTitle>
        <Notice>
          No policy on a folder: everyone in the company can open it (today&apos;s behaviour). A policy with allowed roles or people
          restricts the folder and everything under it to them. A deny always wins. Applies to Files search, browsing, downloads,
          share links, source view and the assistant. The bylaws library stays firm-wide. Owner decision D-8 is still open.
        </Notice>
        {data.tableMissing && <Notice tone="error">Folder policies are not set up in this database (prisma/manual/2026-12-09-nas-folder-policy.sql). Files stay company-wide.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {ok && <Notice tone="ok">{ok}</Notice>}
        {data.policies.length === 0 ? <Empty>No folder policies. Every NAS folder is company-wide.</Empty> : (
          <ul className="space-y-2">
            {data.policies.map((p) => (
              <li key={p.id} className={`bg-surface-raised border border-border-default rounded-card p-3 text-xs space-y-1 ${p.isActive ? '' : 'opacity-60'}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-text-primary break-all">{p.server ? `${p.server}:` : 'every NAS:'}{p.pathPrefix}</p>
                  <div className="flex gap-2 shrink-0">
                    <button type="button" className="underline" onClick={() => { setEditing(p); setForm({ ...EMPTY, ...p, server: p.server ?? '', note: p.note ?? '' }) }}>Edit</button>
                    <button type="button" className="underline text-status-danger" onClick={() => void remove(p)}>Remove</button>
                  </div>
                </div>
                {(p.allowRoles.length > 0 || p.allowUserIds.length > 0) && <p>Only: {[nameOf(p.allowRoles, roles), nameOf(p.allowUserIds, userOptions)].filter(Boolean).join('; ')}</p>}
                {(p.denyRoles.length > 0 || p.denyUserIds.length > 0) && <p className="text-status-danger">Never: {[nameOf(p.denyRoles, roles), nameOf(p.denyUserIds, userOptions)].filter(Boolean).join('; ')}</p>}
                {p.note && <p className="text-text-secondary">{p.note}</p>}
                {!p.isActive && <p className="text-text-muted">Inactive</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 min-w-0">
        <SectionTitle>{editing ? 'Edit policy' : 'Add policy'}</SectionTitle>
        <div className="bg-surface-raised border border-border-default rounded-card p-3 space-y-3">
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <Field label="NAS (empty = every NAS)"><input className={inputCls} value={form.server} onChange={(e) => setForm((f) => ({ ...f, server: e.target.value }))} placeholder="WD" /></Field>
            <Field label="Folder"><input className={inputCls} value={form.pathPrefix} onChange={(e) => setForm((f) => ({ ...f, pathPrefix: e.target.value }))} placeholder="/HR" /></Field>
          </div>
          <Chooser label="Allowed roles" options={roles} value={form.allowRoles} onChange={(v) => setForm((f) => ({ ...f, allowRoles: v }))} />
          <Chooser label="Allowed people" options={userOptions} value={form.allowUserIds} onChange={(v) => setForm((f) => ({ ...f, allowUserIds: v }))} />
          <Chooser label="Denied roles (wins over allow)" options={roles} value={form.denyRoles} onChange={(v) => setForm((f) => ({ ...f, denyRoles: v }))} />
          <Chooser label="Denied people (wins over allow)" options={userOptions} value={form.denyUserIds} onChange={(v) => setForm((f) => ({ ...f, denyUserIds: v }))} />
          <Field label="Note"><input className={inputCls} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="HR records: HR team and admins only" /></Field>
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} /> Active
          </label>
          {form.allowRoles.length + form.allowUserIds.length > 0 && !form.allowRoles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN') && (
            <p className="text-[11px] text-status-warning">Admins are not in the allow list: they will not see this folder either.</p>
          )}
          <div className="flex gap-2">
            <button type="button" className={btn.primary} disabled={busy || !form.pathPrefix.trim()} onClick={() => void save()}>{busy ? 'Saving…' : editing ? 'Save policy' : 'Add policy'}</button>
            {editing && <button type="button" className={btn.subtle} onClick={() => { setEditing(null); setForm(EMPTY) }}>Cancel</button>}
          </div>
        </div>
      </section>
    </div>
  )
}
