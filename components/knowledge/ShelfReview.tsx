'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { Empty, Field, Notice, Pill, SectionTitle, Shimmer, api, btn, day, inputCls } from './ui'

interface Doc { id: string; fileName: string; title: string | null; jurisdictionState: string | null; status: string; year: number | null }
interface Cite { documentId: string; page: string; quote: string; label: string }
interface Item {
  id: string; question: string; aliases: string[]; state: string | null; answer: string
  citations: Array<{ documentId: string; page: number | null; quote: string }>
  status: 'active' | 'needs_review' | 'retired'; staleNote: string | null; version: number
  approvedByName: string | null; approvedAt: string; reviewBy: string | null; servedCount: number; lastServedAt: string | null
}
interface Draft { id: string | null; fromQueryLogId: string | null; question: string; aliases: string; state: string; answer: string; reviewDays: string; cites: Cite[] }

const EMPTY: Draft = { id: null, fromQueryLogId: null, question: '', aliases: '', state: '', answer: '', reviewDays: '182', cites: [] }
const FILTERS = [['needs_review', 'Needs review'], ['active', 'Served'], ['retired', 'Retired'], ['all', 'All']] as const

/** Firm-approved answers (feature 11): what is served, what a document change has withdrawn, and the form to approve one. */
export default function ShelfReview() {
  const params = useSearchParams()
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('needs_review')
  const [items, setItems] = useState<Item[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [draft, setDraft] = useState<Draft | null>(null)
  const [docQ, setDocQ] = useState('')
  const [docs, setDocs] = useState<Doc[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await api<{ items: Item[]; counts: Record<string, number>; tableMissing?: boolean }>(`/api/admin/shelf?status=${filter}`)
    if (r.error) { setError(r.error); setItems([]); return }
    if (r.data?.tableMissing) setError('The shelf table is not set up on this database yet (prisma/manual/2026-12-09-approved-answers.sql).')
    setItems(r.data?.items ?? []); setCounts(r.data?.counts ?? {})
  }, [filter])
  useEffect(() => { void load() }, [load])

  // Opened from Feedback ("Approve an answer"): prefill the question, state and the documents it was answered from.
  const from = params.get('from')
  useEffect(() => {
    if (!from) return
    void (async () => {
      const r = await api<{ prefill: { queryLogId: string; question: string; state: string | null; documents: Doc[] } }>(`/api/admin/shelf?fromQueryLogId=${encodeURIComponent(from)}`)
      if (r.error || !r.data) { setError(r.error ?? 'Could not load that question'); return }
      const p = r.data.prefill
      setDraft({ ...EMPTY, fromQueryLogId: p.queryLogId, question: p.question, state: p.state ?? '', cites: [] })
      setDocs(p.documents)
    })()
  }, [from])

  useEffect(() => {
    if (!draft) return
    const t = setTimeout(async () => {
      const r = await api<{ documents: Doc[] }>(`/api/admin/shelf?docs=${encodeURIComponent(docQ)}`)
      if (!r.error && (docQ || !draft.fromQueryLogId)) setDocs(r.data?.documents ?? [])
    }, 250)
    return () => clearTimeout(t)
  }, [docQ, draft])

  const edit = (it: Item) => setDraft({
    id: it.id, fromQueryLogId: null, question: it.question, aliases: it.aliases.join('\n'), state: it.state ?? '', answer: it.answer, reviewDays: '182',
    cites: it.citations.map((c) => ({ documentId: c.documentId, page: c.page ? String(c.page) : '', quote: c.quote, label: c.documentId })),
  })

  async function save() {
    if (!draft) return
    setBusy(true); setError(null); setOk(null)
    const json = {
      question: draft.question, aliases: draft.aliases.split('\n').map((a) => a.trim()).filter(Boolean), state: draft.state || null,
      answer: draft.answer, reviewDays: Number(draft.reviewDays), fromQueryLogId: draft.fromQueryLogId,
      citations: draft.cites.map((c) => ({ documentId: c.documentId, page: c.page ? Number(c.page) : null, quote: c.quote })),
    }
    const r = draft.id ? await api(`/api/admin/shelf/${draft.id}`, { method: 'PUT', json }) : await api('/api/admin/shelf', { method: 'POST', json })
    setBusy(false)
    if (r.error) { setError(r.error); return }
    setOk(draft.id ? 'Re-approved against the documents as they are now.' : 'Approved. It is served from now on for this question.')
    setDraft(null); void load()
  }

  async function retire(it: Item) {
    const note = window.prompt('Why retire this answer? (kept on record)') ?? ''
    const r = await api(`/api/admin/shelf/${it.id}`, { method: 'DELETE', json: { note } })
    if (r.error) setError(r.error); else void load()
  }

  const setCite = (i: number, patch: Partial<Cite>) => draft && setDraft({ ...draft, cites: draft.cites.map((c, j) => (j === i ? { ...c, ...patch } : c)) })

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {ok && <Notice tone="ok">{ok}</Notice>}

      {draft ? (
        <div className="space-y-3 border border-border-default rounded-card p-3">
          <SectionTitle right={<button className={btn.subtle} onClick={() => setDraft(null)}>Cancel</button>}>{draft.id ? 'Edit and re-approve' : 'Approve an answer'}</SectionTitle>
          <Field label="Question" hint="Served only for this question with the same numbers (plot size, road width, floors).">
            <input className={inputCls} value={draft.question} onChange={(e) => setDraft({ ...draft, question: e.target.value })} />
          </Field>
          <Field label="Other phrasings, one per line" hint="Same question, same numbers, different words.">
            <textarea className={inputCls} rows={2} value={draft.aliases} onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="State" hint="Empty = central codes (Central tab).">
              <input className={inputCls} value={draft.state} onChange={(e) => setDraft({ ...draft, state: e.target.value })} placeholder="e.g. Uttarakhand" />
            </Field>
            <Field label="Review after (days)"><input className={inputCls} value={draft.reviewDays} onChange={(e) => setDraft({ ...draft, reviewDays: e.target.value })} /></Field>
          </div>
          <Field label="Answer" hint="Markdown. Say what the rule is and any condition on it.">
            <textarea className={inputCls} rows={6} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
          </Field>
          <div className="space-y-2">
            <span className="block font-mono text-[10px] uppercase tracking-widest text-text-muted">The lines it rests on</span>
            {draft.cites.map((c, i) => (
              <div key={i} className="grid grid-cols-[1fr_70px_auto] gap-2 items-start">
                <div className="space-y-1">
                  <div className="text-[11px] text-text-secondary truncate">{c.label}</div>
                  <textarea className={inputCls} rows={2} placeholder="Paste the exact line from the document" value={c.quote} onChange={(e) => setCite(i, { quote: e.target.value })} />
                </div>
                <input className={inputCls} placeholder="page" value={c.page} onChange={(e) => setCite(i, { page: e.target.value })} />
                <button className={btn.subtle} onClick={() => setDraft({ ...draft, cites: draft.cites.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            <input className={inputCls} placeholder="Find a registry document to cite (file name, title or state)" value={docQ} onChange={(e) => setDocQ(e.target.value)} />
            <div className="max-h-40 overflow-auto divide-y divide-border-default border border-border-default rounded-card">
              {docs.map((d) => (
                <button key={d.id} className="w-full text-left px-2 py-1 text-xs hover:bg-surface-raised flex justify-between gap-2"
                  onClick={() => setDraft({ ...draft, cites: [...draft.cites, { documentId: d.id, page: '', quote: '', label: d.fileName }] })}>
                  <span className="truncate">{d.fileName}</span>
                  <span className="text-text-muted whitespace-nowrap">{d.jurisdictionState ?? 'central'} {d.year ?? ''} {d.status}</span>
                </button>
              ))}
              {docs.length === 0 && <div className="px-2 py-1 text-xs text-text-muted">No documents found.</div>}
            </div>
          </div>
          <button className={btn.primary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : draft.id ? 'Re-approve' : 'Approve'}</button>
        </div>
      ) : (
        <SectionTitle right={<button className={btn.primary} onClick={() => setDraft(EMPTY)}>Approve an answer</button>}>
          {FILTERS.map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)} className={`mr-3 ${filter === k ? 'text-text-primary' : ''}`}>
              {label}{k !== 'all' && counts[k] ? ` ${counts[k]}` : ''}
            </button>
          ))}
        </SectionTitle>
      )}

      {!draft && (items === null ? <Shimmer /> : items.length === 0 ? (
        <Empty>{filter === 'needs_review' ? 'Nothing waiting. An answer lands here when a document it cites changes or its review date passes.' : 'No answers here.'}</Empty>
      ) : (
        <ul className="divide-y divide-border-default border border-border-default rounded-card">
          {items.map((it) => (
            <li key={it.id} className="p-3 space-y-1">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm text-text-primary">{it.question}</div>
                <Pill value={it.status === 'active' ? 'approved' : it.status === 'needs_review' ? 'proposed' : 'superseded'} label={it.status === 'active' ? 'served' : it.status} />
              </div>
              {it.staleNote && <div className="text-xs text-status-warning">Withdrawn: {it.staleNote}</div>}
              <div className="text-[11px] text-text-secondary">
                {it.state ?? 'central'} · {it.citations.length} cited line{it.citations.length === 1 ? '' : 's'} · approved by {it.approvedByName ?? 'unknown'} {day(it.approvedAt)}
                {it.reviewBy ? ` · review ${day(it.reviewBy)}` : ''} · served {it.servedCount} time{it.servedCount === 1 ? '' : 's'}
              </div>
              {it.status !== 'retired' && (
                <div className="flex gap-2 pt-1">
                  <button className={btn.subtle} onClick={() => edit(it)}>{it.status === 'needs_review' ? 'Check and re-approve' : 'Edit'}</button>
                  <button className={btn.danger} onClick={() => void retire(it)}>Retire</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ))}
    </div>
  )
}
