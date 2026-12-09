'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { APPROVAL_KINDS, APPROVAL_STATUSES, KIND_LABEL, STATUS_LABEL, attention, attentionRank, type ApprovalStatus, type Attention } from '@/lib/approvals/rules'

interface Approval {
  id: string; kind: string; title: string | null; authority: string | null; referenceNo: string | null; status: ApprovalStatus
  appliedOn: string | null; decidedOn: string | null; validUntil: string | null; nextActionOn: string | null; note: string | null
}
interface Event { id: string; approvalId: string; status: string; change: Record<string, [unknown, unknown]>; note: string | null; createdAt: string; userName: string | null }
type Draft = Record<'kind' | 'title' | 'authority' | 'referenceNo' | 'status' | 'appliedOn' | 'decidedOn' | 'validUntil' | 'nextActionOn' | 'note' | 'eventNote', string>

const DAY = 86_400_000
const toDate = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null)
const short = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
const name = (a: Approval) => (a.kind === 'other' ? a.title ?? 'Approval' : KIND_LABEL[a.kind] ?? a.kind) + (a.kind !== 'other' && a.title ? ` (${a.title})` : '')

const ATTN_TEXT: Record<Attention['level'], (d: number) => string> = {
  expired: (d) => `lapsed ${d} day${d === 1 ? '' : 's'} ago`,
  query: () => 'authority raised a query',
  action_due: (d) => `next step ${d} day${d === 1 ? '' : 's'} late`,
  expiring: (d) => `lapses in ${d} day${d === 1 ? '' : 's'}`,
  waiting: (d) => `with the authority for ${d} day${d === 1 ? '' : 's'}`,
  none: () => '',
}
const ATTN_TONE: Record<Attention['level'], string> = {
  expired: 'text-status-danger', query: 'text-status-warning', action_due: 'text-status-warning', expiring: 'text-status-warning', waiting: 'text-text-secondary', none: 'text-text-muted',
}

const empty: Draft = { kind: 'building_sanction', title: '', authority: '', referenceNo: '', status: 'not_started', appliedOn: '', decidedOn: '', validUntil: '', nextActionOn: '', note: '', eventNote: '' }
const draftOf = (a: Approval): Draft => ({ kind: a.kind, title: a.title ?? '', authority: a.authority ?? '', referenceNo: a.referenceNo ?? '', status: a.status, appliedOn: a.appliedOn?.slice(0, 10) ?? '', decidedOn: a.decidedOn?.slice(0, 10) ?? '', validUntil: a.validUntil?.slice(0, 10) ?? '', nextActionOn: a.nextActionOn?.slice(0, 10) ?? '', note: a.note ?? '', eventNote: '' })

const input = 'w-full bg-surface-raised border border-border-default rounded-card px-2 py-1 text-xs text-text-primary'

/**
 * Approvals and NOCs as permit lanes on one time axis: the time each spent
 * with the authority (hatched), the period it is valid (solid; amber when
 * lapsing, red when lapsed), the next step (a notch) and today (a rule
 * across every lane). What needs doing is visible before any row is read.
 */
export default function ApprovalsTab({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<Approval[] | null>(null)
  const [events, setEvents] = useState<Event[]>([])
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const today = useMemo(() => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z'), [])

  const load = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/approvals`, { credentials: 'include' }).then((x) => x.json()).catch(() => null)
    if (!r || r.error) { setError(r?.error ?? 'Could not load approvals'); setItems([]); return }
    setItems(r.data.items); setEvents(r.data.events)
  }, [projectId])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => (items ?? []).map((a) => {
    const at = attention({ status: a.status, appliedOn: toDate(a.appliedOn), decidedOn: toDate(a.decidedOn), validUntil: toDate(a.validUntil), nextActionOn: toDate(a.nextActionOn) }, today)
    return { a, at }
  }).sort((x, y) => attentionRank(x.at) - attentionRank(y.at)), [items, today])

  // The axis: six months back to a year ahead, widened to every date entered (at most ten years).
  const [t0, t1] = useMemo(() => {
    const dates = (items ?? []).flatMap((a) => [a.appliedOn, a.decidedOn, a.validUntil, a.nextActionOn]).map(toDate).filter((d): d is Date => !!d).map((d) => d.getTime())
    const lo = Math.min(today.getTime() - 182 * DAY, ...dates)
    const hi = Math.max(today.getTime() + 365 * DAY, ...dates)
    return [lo, Math.min(hi, lo + 3650 * DAY)]
  }, [items, today])
  const x = (d: Date | null) => (d ? Math.max(0, Math.min(100, ((d.getTime() - t0) / (t1 - t0)) * 100)) : null)
  const years = useMemo(() => {
    const out: number[] = []
    for (let y = new Date(t0).getUTCFullYear() + 1; Date.UTC(y, 0, 1) < t1; y++) out.push(y)
    return out
  }, [t0, t1])

  async function save() {
    setBusy(true); setError(null)
    const body = JSON.stringify(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v === '' ? null : v])))
    const url = open === 'new' ? `/api/projects/${projectId}/approvals` : `/api/projects/${projectId}/approvals/${open}`
    const r = await fetch(url, { method: open === 'new' ? 'POST' : 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body }).then((x) => x.json()).catch(() => null)
    setBusy(false)
    if (!r || r.error) { setError(r?.error ?? 'Could not save'); return }
    setOpen(null); void load()
  }

  const counts = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.at.level]: (m[r.at.level] ?? 0) + 1 }), {})
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: e.target.value })

  const editor = (
    <div className="border border-border-default rounded-card p-3 space-y-2 text-xs">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <label className="space-y-0.5"><span className="text-text-muted">Approval</span>
          <select className={input} value={draft.kind} onChange={set('kind')}>{APPROVAL_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="space-y-0.5"><span className="text-text-muted">{draft.kind === 'other' ? 'Name' : 'Detail (optional)'}</span><input className={input} value={draft.title} onChange={set('title')} placeholder="e.g. Block B" /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Authority</span><input className={input} value={draft.authority} onChange={set('authority')} placeholder="e.g. MDDA, UK Fire Services" /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Reference no.</span><input className={input} value={draft.referenceNo} onChange={set('referenceNo')} /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Status</span>
          <select className={input} value={draft.status} onChange={set('status')}>{APPROVAL_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
        <label className="space-y-0.5"><span className="text-text-muted">Applied on</span><input type="date" className={input} value={draft.appliedOn} onChange={set('appliedOn')} /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Decided on</span><input type="date" className={input} value={draft.decidedOn} onChange={set('decidedOn')} /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Valid until (from the letter)</span><input type="date" className={input} value={draft.validUntil} onChange={set('validUntil')} /></label>
        <label className="space-y-0.5"><span className="text-text-muted">Next step by</span><input type="date" className={input} value={draft.nextActionOn} onChange={set('nextActionOn')} /></label>
        <label className="space-y-0.5 col-span-2 md:col-span-3"><span className="text-text-muted">Standing note</span><input className={input} value={draft.note} onChange={set('note')} /></label>
      </div>
      <label className="block space-y-0.5"><span className="text-text-muted">What happened (kept in the history: the authority&apos;s query, a site inspection, a fee paid)</span>
        <textarea className={input} rows={2} value={draft.eventNote} onChange={set('eventNote')} /></label>
      <div className="flex gap-2">
        <button className="h-7 px-3 rounded-card bg-text-primary text-surface text-[10px] font-mono uppercase tracking-widest disabled:opacity-40" disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : 'Save'}</button>
        <button className="h-7 px-3 rounded-card border border-border-default text-[10px] font-mono uppercase tracking-widest text-text-secondary" onClick={() => setOpen(null)}>Cancel</button>
      </div>
      {open !== 'new' && (
        <ol className="pt-2 space-y-1 border-t border-border-default">
          {events.filter((e) => e.approvalId === open).map((e) => (
            <li key={e.id} className="text-[11px]">
              <span className="font-mono text-text-muted">{short(e.createdAt)}</span> <span className="text-text-primary">{e.userName ?? 'someone'}</span>
              {Object.entries(e.change).length > 0 && <span className="text-text-secondary"> · {Object.entries(e.change).map(([k, [a, b]]) => `${k}: ${a ?? 'none'} to ${b ?? 'none'}`).join('; ')}</span>}
              {e.note && <div className="pl-4 text-text-primary">“{e.note}”</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )

  if (items === null) return <p className="text-xs text-text-secondary">Loading approvals…</p>
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-text-primary">
          {rows.length === 0 ? 'No approvals recorded for this project yet.' : (['expired', 'query', 'action_due', 'expiring'] as const).filter((l) => counts[l]).map((l) => `${counts[l]} ${l === 'expired' ? 'lapsed' : l === 'query' ? 'with a query open' : l === 'action_due' ? 'with a late next step' : 'lapsing soon'}`).join(' · ') || 'Nothing needs attention.'}
        </p>
        <button className="h-7 px-3 rounded-card border border-border-default text-[10px] font-mono uppercase tracking-widest text-text-secondary hover:text-text-primary" onClick={() => { setDraft(empty); setOpen('new') }}>Add an approval</button>
      </div>
      {error && <p className="text-xs text-status-danger">{error}</p>}
      {open === 'new' && editor}
      {rows.length > 0 && (
        <div className="relative">
          <div className="grid grid-cols-[minmax(12rem,18rem)_1fr] text-[10px] font-mono text-text-muted">
            <span />
            <div className="relative h-4">{years.map((y) => <span key={y} className="absolute -translate-x-1/2" style={{ left: `${x(new Date(Date.UTC(y, 0, 1)))}%` }}>{y}</span>)}</div>
          </div>
          {rows.map(({ a, at }) => {
            const applied = x(toDate(a.appliedOn)), decided = x(toDate(a.decidedOn)), valid = x(toDate(a.validUntil)), next = x(toDate(a.nextActionOn)), now = x(today)!
            const waitEnd = decided ?? (['submitted', 'query_raised'].includes(a.status) ? now : null)
            const validTone = at.level === 'expired' ? 'bg-status-danger' : at.level === 'expiring' ? 'bg-status-warning' : 'bg-status-success'
            return (
              <div key={a.id} className="border-t border-border-default">
                <button className="w-full grid grid-cols-[minmax(12rem,18rem)_1fr] items-center gap-0 py-1.5 text-left hover:bg-surface-raised" onClick={() => { setDraft(draftOf(a)); setOpen(open === a.id ? null : a.id) }}>
                  <span className="pr-3">
                    <span className="block text-xs text-text-primary truncate">{name(a)}</span>
                    <span className="block text-[10px] text-text-secondary truncate">{STATUS_LABEL[a.status]}{a.authority ? ` · ${a.authority}` : ''}{a.referenceNo ? ` · ${a.referenceNo}` : ''}</span>
                    {at.level !== 'none' && <span className={`block text-[10px] ${ATTN_TONE[at.level]}`}>{ATTN_TEXT[at.level]('days' in at ? at.days : 0)}</span>}
                  </span>
                  <span className="relative h-6 block">
                    <span className="absolute inset-y-0 w-px bg-text-primary/60" style={{ left: `${now}%` }} title="today" />
                    {applied !== null && waitEnd !== null && waitEnd > applied && (
                      <span className="absolute top-2 h-2 rounded-sm bg-[repeating-linear-gradient(135deg,var(--tw-gradient-stops))] from-border-strong via-transparent to-transparent border border-border-strong" style={{ left: `${applied}%`, width: `${waitEnd - applied}%` }} title={`with the authority from ${short(a.appliedOn)}`} />
                    )}
                    {decided !== null && valid !== null && valid > decided && a.status === 'approved' && (
                      <span className={`absolute top-1.5 h-3 rounded-sm ${validTone}`} style={{ left: `${decided}%`, width: `${valid - decided}%` }} title={`valid ${short(a.decidedOn)} to ${short(a.validUntil)}`} />
                    )}
                    {a.status === 'approved' && decided !== null && valid === null && <span className="absolute top-1.5 h-3 w-1 bg-status-success" style={{ left: `${decided}%` }} title={`approved ${short(a.decidedOn)}; no expiry entered`} />}
                    {a.status === 'rejected' && decided !== null && <span className="absolute top-1 h-4 w-1 bg-status-danger" style={{ left: `${decided}%` }} title={`rejected ${short(a.decidedOn)}`} />}
                    {next !== null && !['approved', 'rejected', 'withdrawn'].includes(a.status) && <span className="absolute top-0.5 h-5 w-0.5 bg-status-warning" style={{ left: `${next}%` }} title={`next step by ${short(a.nextActionOn)}`} />}
                  </span>
                </button>
                {open === a.id && editor}
              </div>
            )
          })}
          <p className="pt-2 text-[10px] font-mono text-text-muted">hatched: with the authority · solid: valid (amber lapsing within 60 days, red lapsed) · notch: next step · rule: today</p>
        </div>
      )}
    </div>
  )
}
