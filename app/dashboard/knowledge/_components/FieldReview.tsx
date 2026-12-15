'use client'

import { useCallback, useEffect, useState } from 'react'

import { Empty, Notice, Pill, Shimmer, api, btn, inputCls } from '@/components/knowledge/ui'

interface Span { page?: number; start?: number; end?: number; quote?: string }
interface Item {
  id: string; documentId: string; field: string; value: unknown; source: string; sourceSpan: Span | null; confidence: number | null
  reviewStatus: string; reviewNote: string | null; version: number; priority: number; fileName: string | null; server: string | null; path: string | null
}
interface Data { items: Item[]; total: number; counts: Record<string, number> }

const FIELDS = ['', 'jurisdictionState', 'instrumentKind', 'status', 'jurisdictionCity', 'docType', 'effectiveFrom', 'validDuring', 'workId',
  'authority', 'notificationNo', 'gazetteDate', 'effectiveTo', 'year', 'authoritativeLanguage', 'title', 'titleEn', 'supersedesId']

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

/**
 * Field review queue (plan P2 ST2.03.03): one proposed value at a time, with
 * the page it was read from and the quoted span. Accept, correct (stored as
 * the reviewer's own value) or reject with a reason. Only approved values are
 * used as hard filters once REGISTRY_APPROVAL_V2 is on.
 */
export default function FieldReview() {
  const [status, setStatus] = useState('proposed')
  const [field, setField] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const q = new URLSearchParams({ status, page: String(page), ...(field ? { field } : {}) })
    const r = await api<Data>(`/api/admin/registry/fields?${q}`)
    if (r.error) { setError(r.error); return }
    setData(r.data)
  }, [status, field, page])
  useEffect(() => { setData(null); void load() }, [load])

  async function act(it: Item, action: 'accept' | 'edit' | 'reject') {
    setBusy(it.id)
    const r = await api(`/api/admin/registry/fields/${encodeURIComponent(it.id)}`, {
      method: 'PATCH', json: { version: it.version, action, value: action === 'edit' ? edits[it.id] : undefined, reason: reasons[it.id] || undefined },
    })
    setBusy(null)
    if (r.error) { setError(r.error); if (r.status === 409) void load(); return }
    void load()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label="Review status" className={inputCls + ' w-auto'} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value) }}>
          <option value="proposed">Proposed</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select>
        <select aria-label="Field" className={inputCls + ' w-auto'} value={field} onChange={(e) => { setPage(1); setField(e.target.value) }}>
          {FIELDS.map((f) => <option key={f} value={f}>{f || 'All fields'}</option>)}
        </select>
        {data && <span className="font-mono text-[10px] text-text-muted">{data.total} in view · {Object.entries(data.counts).map(([k, n]) => `${n} ${k}`).join(', ')}</span>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Notice>
        Check each value against the page it was read from. Accept only what the page says; correct a wrong value; reject with a reason.
        State, kind and status come first: they decide which documents an answer may use.
      </Notice>
      {!data ? <Shimmer rows={4} /> : data.items.length === 0 ? <Empty>Nothing to review here.</Empty> : (
        <ul className="space-y-2">
          {data.items.map((it) => {
            const pdf = it.server && it.path
              ? `/api/nas/download?server=${encodeURIComponent(it.server)}&path=${encodeURIComponent(it.path)}&inline=1${it.sourceSpan?.page ? `#page=${it.sourceSpan.page}` : ''}`
              : null
            return (
              <li key={it.id} className="bg-surface-raised border border-border-default rounded-card p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill value={it.reviewStatus} />
                  <span className="font-mono text-[10px] text-text-muted">priority {it.priority} · {it.source} · confidence {it.confidence?.toFixed(2) ?? '-'}</span>
                  <span className="text-xs text-text-primary break-all">{it.fileName ?? it.documentId}</span>
                  {pdf && <a className="text-xs underline text-text-secondary" href={pdf} target="_blank" rel="noreferrer">Open page {it.sourceSpan?.page ?? ''}</a>}
                </div>
                <p className="text-xs"><span className="text-text-muted">{it.field}:</span> <span className="font-semibold text-text-primary">{show(it.value)}</span></p>
                {it.sourceSpan?.quote
                  ? <blockquote className="text-xs border-l-2 border-border-strong pl-2 text-text-secondary">“{it.sourceSpan.quote}”</blockquote>
                  : <p className="text-xs text-text-muted">No quoted span (backfilled or legacy value): check the document itself.</p>}
                {it.reviewNote && <p className="font-mono text-[10px] text-text-muted">{it.reviewNote}</p>}
                {it.reviewStatus !== 'rejected' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input className={inputCls + ' w-48'} aria-label="Corrected value" placeholder="Corrected value" value={edits[it.id] ?? ''}
                      onChange={(e) => setEdits((m) => ({ ...m, [it.id]: e.target.value }))} />
                    <input className={inputCls + ' flex-1 min-w-[12rem]'} aria-label="Reason" placeholder="Reason (needed to reject)" value={reasons[it.id] ?? ''}
                      onChange={(e) => setReasons((m) => ({ ...m, [it.id]: e.target.value }))} />
                    {it.reviewStatus !== 'approved' && <button type="button" disabled={busy === it.id} className={btn.accent} onClick={() => void act(it, 'accept')}>Accept</button>}
                    <button type="button" disabled={busy === it.id || !edits[it.id]} className={btn.subtle} onClick={() => void act(it, 'edit')}>Save correction</button>
                    <button type="button" disabled={busy === it.id || !reasons[it.id]} className={btn.danger} onClick={() => void act(it, 'reject')}>Reject</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {data && data.total > 50 && (
        <div className="flex items-center gap-2">
          <button type="button" className={btn.subtle} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <span className="font-mono text-[10px] text-text-muted">page {page} of {Math.ceil(data.total / 50)}</span>
          <button type="button" className={btn.subtle} disabled={page * 50 >= data.total} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      )}
    </div>
  )
}
