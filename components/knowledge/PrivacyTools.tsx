'use client'

import { useState } from 'react'

import { Field, Notice, SectionTitle, api, btn, inputCls } from './ui'

interface Counts { user: { id: string; name: string }; dryRun: boolean; queryLogs: number; feedback: number; conversations: number; messages: number; skipped?: string[] }

/** DPDP erasure (gap A14): dry-run counts first; real erasure by a Super Admin. */
export default function PrivacyTools({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [userId, setUserId] = useState('')
  const [confirm, setConfirm] = useState('')
  const [counts, setCounts] = useState<Counts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Counts | null>(null)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<Array<{ id: string; name: string; email?: string }>>([])

  async function lookup() {
    const r = await api<{ items: Array<{ id: string; name: string; email?: string }> }>(`/api/users?search=${encodeURIComponent(search.trim())}&limit=10`)
    setFound(r.data?.items ?? [])
    if (r.error) setError(r.error)
  }

  async function run(dryRun: boolean) {
    setBusy(true); setError(null); setDone(null)
    const r = await api<Counts>('/api/admin/privacy/erase', { method: 'POST', json: { userId: userId.trim(), dryRun, confirm: dryRun ? undefined : confirm.trim() } })
    setBusy(false)
    if (r.error || !r.data) { setError(r.error ?? 'Failed'); return }
    if (dryRun) setCounts(r.data)
    else { setDone(r.data); setCounts(null); setConfirm('') }
  }

  const line = (c: Counts) => `${c.queryLogs} search log rows, ${c.feedback} feedback rows, ${c.conversations} assistant conversations with ${c.messages} messages`

  return (
    <div className="max-w-2xl space-y-3">
      <SectionTitle>Erase a person&apos;s RAG and assistant data</SectionTitle>
      <Notice>
        Follow docs/runbooks/dpdp-erasure.md. Record the request first. Count, copy the counts into the register, then erase.
        Erasure cannot be undone. Search logs and feedback are also deleted automatically after one year.
      </Notice>
      <div className="flex gap-2 items-end">
        <div className="flex-1"><Field label="Find by name"><input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void lookup() }} /></Field></div>
        <button type="button" className={btn.subtle} disabled={!search.trim()} onClick={() => void lookup()}>Find</button>
      </div>
      {found.length > 0 && (
        <ul className="text-xs space-y-1">
          {found.map((u) => (
            <li key={u.id}><button type="button" className="underline" onClick={() => { setUserId(u.id); setCounts(null); setDone(null); setFound([]) }}>{u.name}</button> <span className="text-text-muted">{u.email} · {u.id}</span></li>
          ))}
        </ul>
      )}
      <Field label="User id" hint="Pick a person above, or paste the id (also for deactivated accounts).">
        <input className={inputCls} value={userId} onChange={(e) => { setUserId(e.target.value); setCounts(null); setDone(null) }} />
      </Field>
      <button type="button" className={btn.subtle} disabled={busy || !userId.trim()} onClick={() => void run(true)}>{busy && !counts ? 'Counting…' : 'Count (dry run)'}</button>
      {error && <Notice tone="error">{error}</Notice>}
      {counts && (
        <div className="bg-surface-raised border border-border-default rounded-card p-3 space-y-2 text-xs">
          <p className="text-text-primary">{counts.user.name}: {line(counts)}.</p>
          {counts.skipped?.length ? <p className="text-text-muted">Skipped: {counts.skipped.join(', ')}</p> : null}
          {isSuperAdmin ? (
            <>
              <Field label="Type the user id again to erase">
                <input className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
              <button type="button" className={btn.danger} disabled={busy || confirm.trim() !== userId.trim()} onClick={() => void run(false)}>
                {busy ? 'Erasing…' : 'Erase permanently'}
              </button>
            </>
          ) : <p className="text-text-secondary">Only a Super Admin can erase. Send them these counts.</p>}
        </div>
      )}
      {done && <Notice tone="ok">Erased for {done.user.name}: {line(done)}. Run the count again to confirm zeros, and record it in the register.</Notice>}
    </div>
  )
}
