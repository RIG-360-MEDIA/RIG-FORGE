'use client'

import { useCallback, useEffect, useState } from 'react'

import { Empty, Notice, Pill, Shimmer, api, btn, inputCls } from './ui'

const REASON_LABELS: Record<string, string> = {
  wrong_figure: 'Wrong figure', wrong_state: 'Wrong state', old_document: 'Old document',
  not_found_but_exists: 'Said not found, but it exists', other: 'Other',
}

interface Item {
  id: string
  queryLogId: string
  rating: 'up' | 'down'
  reasons: string[]
  comment: string | null
  reviewStatus: string
  reviewNote: string | null
  route: string
  createdAt: string
  userName: string | null
  query: null | {
    question: string; source: string; state: string | null; area: string | null; outcome: string
    passages: Array<{ path: string; chunkIndex: number; score: number }> | null
    topScore: number | null; allMatched: boolean | null; cited: number | null; provider: string | null; model: string | null; createdAt: string
  }
}
interface Data { window: { from: string; to: string; days: number }; totals: Record<string, number>; items: Item[]; tableMissing?: boolean }

/** Weekly review of answer feedback (gap G4): thumbs-down with the logged question and passages. */
export default function FeedbackReview() {
  const [days, setDays] = useState('7')
  const [rating, setRating] = useState('down')
  const [status, setStatus] = useState('open')
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setError(null)
    const r = await api<Data>(`/api/admin/feedback?days=${days}&rating=${rating}${status ? `&status=${status}` : ''}`)
    if (r.error) { setError(r.error); return }
    setData(r.data)
  }, [days, rating, status])
  useEffect(() => { setData(null); void load() }, [load])

  async function mark(id: string, reviewStatus: string) {
    const r = await api(`/api/admin/feedback/${id}`, { method: 'PATCH', json: { reviewStatus, reviewNote: notes[id] ?? undefined } })
    if (r.error) { setError(r.error); return }
    void load()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label="Window" className={inputCls + ' w-auto'} value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select>
        <select aria-label="Rating" className={inputCls + ' w-auto'} value={rating} onChange={(e) => setRating(e.target.value)}>
          <option value="down">Thumbs down</option><option value="up">Thumbs up</option><option value="all">All</option>
        </select>
        <select aria-label="Review status" className={inputCls + ' w-auto'} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">Open</option><option value="reviewed">Reviewed</option><option value="actioned">Actioned</option><option value="">Any</option>
        </select>
        {data && <span className="font-mono text-[10px] text-text-muted">This window: {data.totals.up ?? 0} up, {data.totals.down ?? 0} down</span>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {data?.tableMissing && <Notice>Feedback is not set up in this database yet (prisma/manual/2026-12-09-rag-feedback.sql).</Notice>}
      <Notice>
        Weekly checklist: for each thumbs-down, open the cited passages, decide whether the answer, the document registry, the
        rules table or the index is wrong, fix it (or add the question to the gold set), then mark it actioned with a note.
      </Notice>
      {!data ? <Shimmer rows={4} /> : data.items.length === 0 ? <Empty>Nothing to review in this window.</Empty> : (
        <ul className="space-y-2">
          {data.items.map((f) => (
            <li key={f.id} className="bg-surface-raised border border-border-default rounded-card p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Pill value={f.rating} label={f.rating === 'down' ? 'thumbs down' : 'thumbs up'} />
                <Pill value={f.reviewStatus} />
                <span className="font-mono text-[10px] text-text-muted">{new Date(f.createdAt).toLocaleString('en-GB')} · {f.userName ?? 'unknown'} · {f.route === 'bylaws_tab' ? 'Bylaws tab' : 'Assistant'}</span>
              </div>
              {f.reasons.length > 0 && <p className="text-xs text-text-primary">{f.reasons.map((r) => REASON_LABELS[r] ?? r).join(', ')}{f.comment ? `: "${f.comment}"` : ''}</p>}
              {f.query ? (
                <div className="text-xs space-y-1">
                  <p className="text-text-primary"><span className="text-text-muted">Question:</span> {f.query.question}{' '}
                    <a href={`/dashboard/knowledge?tab=shelf&from=${encodeURIComponent(f.queryLogId)}`} className="underline text-text-secondary hover:text-text-primary whitespace-nowrap">Write the approved answer</a>
                  </p>
                  <p className="font-mono text-[10px] text-text-muted">
                    {f.query.source} · {f.query.state ?? f.query.area ?? 'all'} · outcome {f.query.outcome} · top score {f.query.topScore?.toFixed(3) ?? '-'}
                    {f.query.allMatched === false ? ' · not all parts matched' : ''} · cited {f.query.cited ?? 0} · {f.query.provider ?? 'no model'}{f.query.model ? `/${f.query.model}` : ''}
                  </p>
                  {f.query.passages?.length ? (
                    <details>
                      <summary className="cursor-pointer text-text-secondary">Passages ({f.query.passages.length})</summary>
                      <ol className="mt-1 space-y-0.5 list-decimal pl-5">
                        {f.query.passages.map((p, i) => (
                          <li key={i} className="font-mono text-[10px] text-text-secondary break-all">
                            {p.path} <span className="text-text-muted">passage {p.chunkIndex}, score {p.score}</span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  ) : null}
                </div>
              ) : <p className="text-xs text-text-muted">The question log for this answer is gone (older than the retention window).</p>}
              <div className="flex flex-wrap items-center gap-2">
                <input className={inputCls + ' flex-1 min-w-[12rem]'} placeholder="Review note (what was wrong, what was fixed)" value={notes[f.id] ?? f.reviewNote ?? ''}
                  onChange={(e) => setNotes((n) => ({ ...n, [f.id]: e.target.value }))} />
                <button type="button" className={btn.subtle} onClick={() => void mark(f.id, 'reviewed')}>Reviewed</button>
                <button type="button" className={btn.accent} onClick={() => void mark(f.id, 'actioned')}>Actioned</button>
                {f.reviewStatus !== 'open' && <button type="button" className={btn.subtle} onClick={() => void mark(f.id, 'open')}>Reopen</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
