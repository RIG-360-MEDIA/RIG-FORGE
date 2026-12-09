'use client'

import { useCallback, useEffect, useState } from 'react'

import RegistryEditor from './RegistryEditor'
import { Empty, Notice, Pill, SectionTitle, Shimmer, api, btn, day, inputCls } from './ui'

export interface RegistryDoc {
  id: string
  fileName: string
  path: string
  server: string
  jurisdictionState: string | null
  docType: string
  status: string
  year: number | null
  effectiveFrom: string | null
  gazetteDate: string | null
  reviewStatus: string
  version: number
  missingDate: boolean
  dateSource?: string | null
}

interface ListData {
  items: RegistryDoc[]
  total: number
  page: number
  pageSize: number
  reviewCounts: Record<string, number>
  states: string[]
  optionalColumns: string[]
}

const TYPES = ['bylaw', 'master_plan', 'zoning_regulation', 'national_code', 'model_regulation', 'amendment', 'government_order', 'circular', 'gazette', 'act', 'bill', 'guidance', 'other']
const STATUSES = ['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'model', 'unknown']

/** Registry review (plan S1.4.3): filter, open, edit, accept, reject, bulk accept. */
export default function RegistryReview() {
  const [filters, setFilters] = useState({ state: '', docType: '', status: '', reviewStatus: 'proposed', missingDate: false, watched: false, q: '' })
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ListData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(filters)) if (v) qs.set(k, v === true ? '1' : String(v))
    qs.set('page', String(page))
    const r = await api<ListData>(`/api/admin/registry?${qs}`)
    setLoading(false)
    if (r.error) { setError(r.error); return }
    setData(r.data)
    setSelected(new Set())
  }, [filters, page])

  useEffect(() => { void load() }, [load])

  const set = (k: keyof typeof filters, v: string | boolean) => { setPage(1); setFilters((f) => ({ ...f, [k]: v })) }

  async function bulkAccept() {
    if (!data || selected.size === 0) return
    setBusy(true); setNotice(null); setError(null)
    const items = data.items.filter((d) => selected.has(d.id)).map((d) => ({ id: d.id, version: d.version }))
    const r = await api<{ accepted: number; failed: Array<{ id: string; error?: string }> }>('/api/admin/registry/bulk-accept', { method: 'POST', json: { items } })
    setBusy(false)
    if (r.error) { setError(r.error); return }
    const failed = r.data?.failed ?? []
    const names = new Map(data.items.map((d) => [d.id, d.fileName]))
    setNotice(`Accepted ${r.data?.accepted ?? 0}.${failed.length ? ` Not accepted: ${failed.map((f) => `${names.get(f.id) ?? f.id} (${f.error})`).join('; ')}` : ''}`)
    void load()
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const allOnPage = !!data && data.items.length > 0 && data.items.every((d) => selected.has(d.id))

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3">
        <SectionTitle right={data ? <span className="font-mono text-[10px] text-text-muted">{Object.entries(data.reviewCounts).map(([k, v]) => `${k} ${v}`).join(' · ')}</span> : null}>
          Documents {data ? `(${data.total})` : ''}
        </SectionTitle>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <select aria-label="State" className={inputCls} value={filters.state} onChange={(e) => set('state', e.target.value)}>
            <option value="">All states</option>
            {(data?.states ?? []).map((s) => <option key={s} value={s}>{s === 'national' ? 'National (no state)' : s}</option>)}
          </select>
          <select aria-label="Type" className={inputCls} value={filters.docType} onChange={(e) => set('docType', e.target.value)}>
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
          </select>
          <select aria-label="Status" className={inputCls} value={filters.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Any status</option>
            {STATUSES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Review status" className={inputCls} value={filters.reviewStatus} onChange={(e) => set('reviewStatus', e.target.value)}>
            <option value="">Any review</option>
            <option value="proposed">Proposed</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
          <input aria-label="Search" className={inputCls} placeholder="File, path or title" value={filters.q} onChange={(e) => set('q', e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input type="checkbox" checked={filters.missingDate} onChange={(e) => set('missingDate', e.target.checked)} /> Missing date
          </label>
          <label className="flex items-center gap-2 text-xs text-text-secondary" title="New or changed files the source watcher found on official sites">
            <input type="checkbox" checked={filters.watched} onChange={(e) => set('watched', e.target.checked)} /> Found by watcher
          </label>
        </div>

        {error && <Notice tone="error">{error}</Notice>}
        {notice && <Notice tone="ok">{notice}</Notice>}

        {loading ? <Shimmer rows={6} /> : !data || data.items.length === 0 ? (
          <Empty>No documents match these filters.</Empty>
        ) : (
          <div className="bg-surface-raised border border-border-default rounded-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left font-mono text-[10px] uppercase tracking-widest text-text-muted border-b border-border-default">
                  <th className="p-2 w-8">
                    <input type="checkbox" aria-label="Select all on this page" checked={allOnPage}
                      onChange={(e) => setSelected(e.target.checked ? new Set(data.items.map((d) => d.id)) : new Set())} />
                  </th>
                  <th className="p-2">Document</th>
                  <th className="p-2">State</th>
                  <th className="p-2">Type / status</th>
                  <th className="p-2">Date</th>
                  <th className="p-2">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {data.items.map((d) => (
                  <tr key={d.id} className={`cursor-pointer hover:bg-text-primary/[0.03] ${openId === d.id ? 'bg-text-primary/[0.05]' : ''}`} onClick={() => setOpenId(d.id)}>
                    <td className="p-2" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${d.fileName}`} checked={selected.has(d.id)}
                        onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(d.id); else n.delete(d.id); return n })} />
                    </td>
                    <td className="p-2 min-w-0 max-w-[18rem]">
                      <p className="text-text-primary truncate" title={d.fileName}>{d.fileName}</p>
                      <p className="font-mono text-[10px] text-text-muted truncate" title={d.path}>{d.server}:{d.path}</p>
                    </td>
                    <td className="p-2 whitespace-nowrap">{d.jurisdictionState ?? <span className="text-text-muted">national</span>}</td>
                    <td className="p-2 whitespace-nowrap">{d.docType.replace(/_/g, ' ')}<br /><span className="text-text-muted">{d.status}</span></td>
                    <td className="p-2 whitespace-nowrap">
                      {d.missingDate ? <span className="text-status-warning">missing</span> : day(d.effectiveFrom ?? d.gazetteDate)}
                      {d.year ? <span className="text-text-muted"> ({d.year})</span> : null}
                      {d.dateSource ? <span className="block font-mono text-[10px] text-text-muted">{d.dateSource.replace(/_/g, ' ')}</span> : null}
                    </td>
                    <td className="p-2"><Pill value={d.reviewStatus} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button type="button" className={btn.subtle} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
            <span className="font-mono text-[10px] text-text-muted">Page {page} of {pages}</span>
            <button type="button" className={btn.subtle} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
          <button type="button" className={btn.accent} disabled={busy || selected.size === 0} onClick={() => void bulkAccept()}
            title="Accept the selected proposals as they stand. Rows that fail a check (e.g. unknown status without a note) are listed.">
            {busy ? 'Accepting…' : `Accept selected (${selected.size})`}
          </button>
        </div>
      </section>

      <section className="min-w-0">
        {openId ? (
          <RegistryEditor key={openId} id={openId} onOpen={setOpenId} onSaved={() => void load()} onClose={() => setOpenId(null)} />
        ) : (
          <Empty>Pick a document to see its proposed fields and evidence.</Empty>
        )}
      </section>
    </div>
  )
}
