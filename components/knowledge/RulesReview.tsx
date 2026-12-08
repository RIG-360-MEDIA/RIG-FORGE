'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { bandWarnings, describeBand } from '@/lib/rules/review'

import RuleForm, { type RuleFormValues, type RuleView } from './RuleForm'
import { Empty, Field, Notice, Pill, SectionTitle, Shimmer, api, btn, inputCls } from './ui'

interface DocRow { id: string; fileName: string; jurisdictionState: string | null; status: string; reviewStatus: string; year: number | null; proposed: number; approved: number }
interface TableRow { id: string; title: string | null; pageFrom: number; pageTo: number }
interface Detail {
  document: { id: string; fileName: string; server: string; path: string; jurisdictionState: string | null; status: string; reviewStatus: string }
  tables: TableRow[]
  rules: RuleView[]
  history: Array<{ id: string; action: string; changedByName: string | null; createdAt: string; ruleId: string | null }>
}

type Mode = { kind: 'none' } | { kind: 'add' } | { kind: 'edit'; rule: RuleView } | { kind: 'supersede'; rule: RuleView }

/** Rules review (plan S1.5.2): per document, add/edit proposed rows, approve, reject, supersede. */
export default function RulesReview() {
  const [q, setQ] = useState('')
  const [docs, setDocs] = useState<DocRow[] | null>(null)
  const [docId, setDocId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [mode, setMode] = useState<Mode>({ kind: 'none' })
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [table, setTable] = useState({ pageFrom: '', pageTo: '', title: '' })

  const loadDocs = useCallback(async () => {
    const r = await api<{ documents: DocRow[] }>(`/api/admin/rules?q=${encodeURIComponent(q)}`)
    if (r.error) { setError(r.error); setDocs([]); return }
    setDocs(r.data?.documents ?? [])
  }, [q])
  useEffect(() => { const t = setTimeout(() => void loadDocs(), 250); return () => clearTimeout(t) }, [loadDocs])

  const loadDetail = useCallback(async (id: string) => {
    const r = await api<Detail>(`/api/admin/rules?documentId=${encodeURIComponent(id)}`)
    if (r.error) { setError(r.error); return }
    setDetail(r.data)
  }, [])
  useEffect(() => { if (docId) { setDetail(null); setMode({ kind: 'none' }); void loadDetail(docId) } }, [docId, loadDetail])

  const warnings = useMemo(() => (detail ? bandWarnings(detail.rules) : []), [detail])

  async function run(label: string, call: () => Promise<{ error: string | null }>) {
    setBusy(true); setError(null); setOk(null)
    const r = await call()
    setBusy(false)
    if (r.error) { setError(r.error); return false }
    setOk(label); setMode({ kind: 'none' }); setNote('')
    if (docId) void loadDetail(docId)
    void loadDocs()
    return true
  }

  const submitForm = (values: RuleFormValues) => {
    if (!docId) return
    if (mode.kind === 'add') void run('Row added (proposed).', () => api('/api/admin/rules', { method: 'POST', json: { documentId: docId, ...values } }))
    if (mode.kind === 'edit') void run('Row saved.', () => api(`/api/admin/rules/${mode.rule.id}`, { method: 'PATCH', json: { version: mode.rule.version, action: 'edit', fields: values } }))
    if (mode.kind === 'supersede') void run('Replacement added (proposed). Approve it to supersede the old row.', () => api(`/api/admin/rules/${mode.rule.id}/supersede`, { method: 'POST', json: { fields: values } }))
  }
  const review = (rule: RuleView, action: 'approve' | 'reject') =>
    void run(action === 'approve' ? 'Approved.' : 'Rejected.', () => api(`/api/admin/rules/${rule.id}`, { method: 'PATCH', json: { version: rule.version, action, note: note.trim() || undefined } }))
  const addTable = () => docId && void run('Table added.', () => api('/api/admin/rules/tables', { method: 'POST', json: { documentId: docId, pageFrom: table.pageFrom, pageTo: table.pageTo || table.pageFrom, title: table.title } }))
    .then((done) => { if (done) setTable({ pageFrom: '', pageTo: '', title: '' }) })

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)]">
      <section className="min-w-0 space-y-2">
        <SectionTitle>Bylaws documents</SectionTitle>
        <input className={inputCls} placeholder="Search file or state" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search documents" />
        {docs === null ? <Shimmer rows={6} /> : docs.length === 0 ? <Empty>No documents.</Empty> : (
          <ul className="bg-surface-raised border border-border-default rounded-card divide-y divide-border-default max-h-[70vh] overflow-y-auto">
            {docs.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setDocId(d.id)} className={`w-full text-left px-3 py-2 hover:bg-text-primary/[0.03] ${docId === d.id ? 'bg-text-primary/[0.05]' : ''}`}>
                  <p className="text-xs text-text-primary truncate" title={d.fileName}>{d.fileName}</p>
                  <p className="font-mono text-[10px] text-text-muted">
                    {d.jurisdictionState ?? 'national'} · {d.status}{d.year ? ` · ${d.year}` : ''} · registry {d.reviewStatus} · rows {d.approved} approved, {d.proposed} proposed
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="min-w-0 space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        {ok && <Notice tone="ok">{ok}</Notice>}
        {!docId ? <Empty>Pick a document to review its rule rows.</Empty> : !detail ? <Shimmer rows={6} /> : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm text-text-primary break-words">{detail.document.fileName}</p>
                <p className="font-mono text-[10px] text-text-muted">{detail.document.jurisdictionState ?? 'national'} · {detail.document.status} · registry {detail.document.reviewStatus}</p>
                {detail.document.reviewStatus !== 'approved' && (
                  <p className="text-[11px] text-status-warning">Approved rows answer questions only once this document is approved and notified in the registry.</p>
                )}
              </div>
              <div className="flex gap-2">
                <a className={btn.subtle + ' inline-flex items-center'} target="_blank" rel="noopener noreferrer"
                  href={`/api/nas/download?server=${encodeURIComponent(detail.document.server)}&path=${encodeURIComponent(detail.document.path)}&inline=1`}>Open PDF</a>
                <button type="button" className={btn.primary} onClick={() => setMode({ kind: 'add' })}>Add row</button>
              </div>
            </div>

            {warnings.length > 0 && <Notice>{warnings.map((w) => <p key={w}>Band check: {w}</p>)}</Notice>}

            {mode.kind !== 'none' && (
              <RuleForm
                key={mode.kind === 'add' ? 'add' : mode.rule.id + mode.kind}
                initial={mode.kind === 'add' ? undefined : mode.rule}
                tables={detail.tables}
                busy={busy}
                submitLabel={mode.kind === 'add' ? 'Add proposed row' : mode.kind === 'edit' ? 'Save row' : 'Add replacement'}
                onSubmit={submitForm}
                onCancel={() => setMode({ kind: 'none' })}
              />
            )}

            <Field label="Note for approve / reject (required to reject)">
              <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="checked against p. 12 of the PDF" />
            </Field>

            {detail.rules.length === 0 ? <Empty>No rule rows yet. Add the first row from the table in the PDF.</Empty> : (
              <div className="bg-surface-raised border border-border-default rounded-card overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left font-mono text-[10px] uppercase tracking-widest text-text-muted border-b border-border-default">
                      <th className="p-2">Case</th><th className="p-2">Plot</th><th className="p-2">Road</th><th className="p-2">Value</th><th className="p-2">Page / text</th><th className="p-2">Status</th><th className="p-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default">
                    {detail.rules.map((r) => (
                      <tr key={r.id} className={r.reviewStatus === 'superseded' || r.reviewStatus === 'rejected' ? 'opacity-60' : ''}>
                        <td className="p-2 whitespace-nowrap">{r.parameter.replace(/_/g, ' ')}<br /><span className="text-text-muted">{r.useType}{r.terrain ? `, ${r.terrain}` : ''}</span></td>
                        <td className="p-2 whitespace-nowrap" title={r.plotAreaRange ?? 'any'}>{describeBand(r.plotAreaRange, 'sq m')}</td>
                        <td className="p-2 whitespace-nowrap" title={r.roadWidthRange ?? 'any'}>{describeBand(r.roadWidthRange, 'm')}</td>
                        <td className="p-2 whitespace-nowrap">{r.value ?? r.valueText} <span className="text-text-muted">{r.unitSi}</span></td>
                        <td className="p-2 min-w-[12rem]"><span className="font-mono text-[10px] text-text-muted">p.{r.page}</span> {r.originalText}</td>
                        <td className="p-2">
                          <Pill value={r.reviewStatus} />
                          {r.supersedesRuleId && <span className="block font-mono text-[10px] text-text-muted">replaces a row</span>}
                        </td>
                        <td className="p-2 whitespace-nowrap space-x-1">
                          {r.reviewStatus === 'proposed' && <>
                            <button type="button" className="underline" onClick={() => setMode({ kind: 'edit', rule: r })}>Edit</button>
                            <button type="button" className="underline text-accent-ink" disabled={busy} onClick={() => review(r, 'approve')}>Approve</button>
                            <button type="button" className="underline text-status-danger" disabled={busy || !note.trim()} onClick={() => review(r, 'reject')}>Reject</button>
                          </>}
                          {r.reviewStatus === 'approved' && <button type="button" className="underline" onClick={() => setMode({ kind: 'supersede', rule: r })}>Supersede</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] items-end">
              <Field label="Table page from"><input className={inputCls} inputMode="numeric" value={table.pageFrom} onChange={(e) => setTable((t) => ({ ...t, pageFrom: e.target.value }))} /></Field>
              <Field label="to"><input className={inputCls} inputMode="numeric" value={table.pageTo} onChange={(e) => setTable((t) => ({ ...t, pageTo: e.target.value }))} /></Field>
              <Field label="Table title"><input className={inputCls} value={table.title} onChange={(e) => setTable((t) => ({ ...t, title: e.target.value }))} placeholder="Table 4: FAR by plot size" /></Field>
              <button type="button" className={btn.subtle} disabled={busy || !table.pageFrom} onClick={addTable}>Add table</button>
            </div>

            <div>
              <SectionTitle>History</SectionTitle>
              {detail.history.length === 0 ? <p className="text-xs text-text-muted">No changes yet.</p> : (
                <ul className="space-y-1 text-xs">
                  {detail.history.slice(0, 30).map((h) => (
                    <li key={h.id} className="font-mono text-[10px] text-text-muted">{new Date(h.createdAt).toLocaleString('en-GB')} · {h.changedByName ?? 'system'} · {h.action.replace(/_/g, ' ')}</li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
