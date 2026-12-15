'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { Field, Notice, Pill, SectionTitle, Shimmer, api, btn, day, inputCls } from './ui'

type Doc = Record<string, unknown> & { id: string; version: number; fileName: string; path: string; server: string; reviewStatus: string; evidence?: Record<string, string> | null }
interface LinkDoc { id: string; fileName: string; status: string; year: number | null }
interface Detail {
  doc: Doc
  optionalColumns: string[]
  history: Array<{ id: string; change: Record<string, [unknown, unknown]>; reason: string | null; changedByName: string | null; createdAt: string }>
  links: { supersedes: LinkDoc | null; inheritsFrom: LinkDoc | null; amends: LinkDoc | null; supersededBy: LinkDoc[]; family: LinkDoc[] }
}

type Kind = 'text' | 'date' | 'year' | 'select' | 'id' | 'list' | 'long'
interface FieldDef { key: string; label: string; kind: Kind; options?: string[]; optional?: boolean }

const FIELDS: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'long' },
  { key: 'jurisdictionState', label: 'State (empty = national)', kind: 'text' },
  { key: 'jurisdictionCity', label: 'City', kind: 'text' },
  { key: 'authority', label: 'Authority', kind: 'text' },
  { key: 'docType', label: 'Type', kind: 'select', options: ['bylaw', 'master_plan', 'zoning_regulation', 'national_code', 'model_regulation', 'amendment', 'government_order', 'circular', 'gazette', 'act', 'bill', 'guidance', 'other'] },
  { key: 'status', label: 'Status', kind: 'select', options: ['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'model', 'unknown'] },
  { key: 'notificationNo', label: 'Notification no.', kind: 'text' },
  { key: 'gazetteDate', label: 'Gazette date', kind: 'date' },
  { key: 'effectiveFrom', label: 'Effective from', kind: 'date' },
  { key: 'effectiveTo', label: 'Effective to', kind: 'date' },
  { key: 'year', label: 'Year', kind: 'year' },
  { key: 'dateSource', label: 'Date source', kind: 'select', options: ['', 'title_page', 'gazette_ref', 'file_name_estimated', 'folder_estimated', 'manual'], optional: true },
  { key: 'authoritativeLanguage', label: 'Authoritative language', kind: 'text' },
  { key: 'languages', label: 'Languages (comma separated)', kind: 'list' },
  { key: 'supersedesId', label: 'Supersedes (document id)', kind: 'id' },
  { key: 'amendsId', label: 'Amends (document id)', kind: 'id', optional: true },
  { key: 'inheritsFromId', label: 'Inherits from (document id)', kind: 'id' },
  { key: 'familyId', label: 'Family id (versions of one instrument)', kind: 'id', optional: true },
  { key: 'reviewNote', label: 'Review note (required to accept "unknown")', kind: 'long' },
]

function toForm(doc: Doc): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of FIELDS) {
    const v = doc[f.key]
    out[f.key] = v === null || v === undefined ? '' : f.kind === 'date' ? day(v) : Array.isArray(v) ? v.join(', ') : String(v)
  }
  return out
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return 'empty'
  if (Array.isArray(v)) return v.join(', ') || 'empty'
  return String(v).length > 40 ? String(v).slice(0, 40) + '…' : String(v)
}

/** One registry row: proposed fields with evidence, edit / accept / reject, links, history. */
export default function RegistryEditor({ id, onOpen, onSaved, onClose }: { id: string; onOpen: (id: string) => void; onSaved: () => void; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    const r = await api<Detail>(`/api/admin/registry/${encodeURIComponent(id)}`)
    if (r.error || !r.data) { setError(r.error ?? 'Not found'); return }
    setDetail(r.data)
    setForm(toForm(r.data.doc))
  }, [id])
  useEffect(() => { void load() }, [load])

  const visible = useMemo(() => FIELDS.filter((f) => !f.optional || detail?.optionalColumns.includes(f.key)), [detail])
  const original = useMemo(() => (detail ? toForm(detail.doc) : {}), [detail])
  const changed = useMemo(() => Object.fromEntries(visible.filter((f) => form[f.key] !== original[f.key]).map((f) => [f.key, f.kind === 'list' ? form[f.key]!.split(',') : form[f.key]])), [form, original, visible])

  async function submit(action: 'edit' | 'accept' | 'reject') {
    if (!detail) return
    setBusy(true); setError(null); setOk(null)
    const r = await api<{ doc: Doc }>(`/api/admin/registry/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      json: { version: detail.doc.version, action, fields: changed, reason: reason.trim() || undefined },
    })
    setBusy(false)
    if (r.error) {
      setError(r.status === 409 ? `${r.error} (your edits are kept here; reload to see theirs)` : r.error)
      return
    }
    setOk(action === 'accept' ? 'Accepted.' : action === 'reject' ? 'Rejected.' : 'Saved.')
    setReason('')
    onSaved()
    void load()
  }

  if (!detail) return error ? <Notice tone="error">{error}</Notice> : <Shimmer rows={8} />
  const { doc, links, history } = detail
  const evidence = (doc.evidence ?? {}) as Record<string, string>
  // A file the source watcher found is still in quarantine on the box: the
  // reviewer reads the official copy at its source URL.
  const watch = (doc.evidence as unknown as { watch?: WatchEvidence } | null)?.watch ?? null
  const inQuarantine = doc.server === 'watch'
  const pdf = inQuarantine && watch?.url ? watch.url : `/api/nas/download?server=${encodeURIComponent(doc.server)}&path=${encodeURIComponent(doc.path)}&inline=1`
  const linkRow = (label: string, l: LinkDoc | null) => l && (
    <li>{label}: <button type="button" className="underline" onClick={() => onOpen(l.id)}>{l.fileName}</button> <span className="text-text-muted">({l.status}{l.year ? `, ${l.year}` : ''})</span></li>
  )

  return (
    <div className="bg-surface-raised border border-border-default rounded-card p-3 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-text-primary break-words">{doc.fileName}</p>
          <p className="font-mono text-[10px] text-text-muted break-all">{doc.server}:{doc.path}</p>
          <p className="font-mono text-[10px] text-text-muted">id {doc.id} · version {doc.version}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Pill value={doc.reviewStatus} />
          <a href={pdf} target="_blank" rel="noopener noreferrer nofollow" className={btn.subtle + ' inline-flex items-center'}>{inQuarantine ? 'Open official PDF' : 'Open PDF'}</a>
          <button type="button" className={btn.subtle} onClick={onClose} aria-label="Close">Close</button>
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {ok && <Notice tone="ok">{ok}</Notice>}

      {watch && <WatchPanel watch={watch} inQuarantine={inQuarantine} />}

      <div className="grid gap-3 sm:grid-cols-2">
        {visible.map((f) => (
          <div key={f.key} className={f.kind === 'long' ? 'sm:col-span-2' : ''}>
            <Field label={f.label} hint={evidence[f.key] ? <>Evidence: {evidence[f.key]}</> : undefined}>
              {f.kind === 'select' ? (
                <select className={inputCls} value={form[f.key] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}>
                  {(f.options ?? []).map((o) => <option key={o} value={o}>{o ? o.replace(/_/g, ' ') : '(none)'}</option>)}
                </select>
              ) : f.kind === 'long' ? (
                <textarea rows={2} className={inputCls} value={form[f.key] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} />
              ) : (
                <input className={inputCls} type={f.kind === 'date' ? 'date' : f.kind === 'year' ? 'number' : 'text'}
                  value={form[f.key] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} />
              )}
            </Field>
            {form[f.key] !== original[f.key] && <p className="mt-0.5 font-mono text-[10px] text-status-warning">was: {show(original[f.key])}</p>}
          </div>
        ))}
      </div>
      {detail.optionalColumns.includes('dateSource') && (
        <p className="text-[11px] text-text-secondary">A date you set or change is recorded with source "manual" unless you choose another source.</p>
      )}

      <Field label="Reason (saved in history; required to reject)">
        <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. checked title page, notification dated 2016-04-01" />
      </Field>

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn.subtle} disabled={busy || Object.keys(changed).length === 0} onClick={() => void submit('edit')}>Save edits</button>
        <button type="button" className={btn.accent} disabled={busy} onClick={() => void submit('accept')}>
          {Object.keys(changed).length ? 'Save and accept' : 'Accept'}
        </button>
        <button type="button" className={btn.danger} disabled={busy || !reason.trim()} onClick={() => void submit('reject')} title="Needs a reason">Reject</button>
      </div>
      {doc.reviewStatus === 'approved' && <p className="text-[11px] text-text-secondary">Saving edits on an approved row sends it back to proposed until it is accepted again.</p>}

      <div>
        <SectionTitle>Links</SectionTitle>
        <ul className="text-xs space-y-1 text-text-primary">
          {linkRow('Supersedes', links.supersedes)}
          {linkRow('Amends', links.amends)}
          {linkRow('Inherits from', links.inheritsFrom)}
          {links.supersededBy.map((l) => <li key={l.id}>Superseded by: <button type="button" className="underline" onClick={() => onOpen(l.id)}>{l.fileName}</button></li>)}
          {links.family.length > 0 && <li>Family: {links.family.map((l, i) => <span key={l.id}>{i ? ', ' : ''}<button type="button" className="underline" onClick={() => onOpen(l.id)}>{l.fileName}{l.year ? ` (${l.year})` : ''}</button></span>)}</li>}
          {!links.supersedes && !links.amends && !links.inheritsFrom && links.supersededBy.length === 0 && links.family.length === 0 && <li className="text-text-muted">No links.</li>}
        </ul>
      </div>

      <div>
        <SectionTitle>History</SectionTitle>
        {history.length === 0 ? <p className="text-xs text-text-muted">No changes yet.</p> : (
          <ul className="space-y-1.5 text-xs">
            {history.map((h) => (
              <li key={h.id} className="border-l-2 border-border-default pl-2">
                <span className="font-mono text-[10px] text-text-muted">{new Date(h.createdAt).toLocaleString('en-GB')} · {h.changedByName ?? 'system'}</span>
                <p className="text-text-primary">{Object.entries(h.change).map(([k, v]) => `${k}: ${show(Array.isArray(v) ? v[0] : '')} → ${show(Array.isArray(v) ? v[1] : v)}`).join('; ')}</p>
                {h.reason && <p className="text-text-secondary">{h.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

interface WatchEvidence {
  sourceId?: string
  url?: string
  listingUrl?: string
  anchorText?: string
  foundAt?: string
  link?: { kind: 'supersedes' | 'amends'; targetId: string; rule: string; evidence: string } | null
  noLinkReason?: string | null
  titlePage?: string
}

/** What the source watcher found: where, when, the proposed link, the first lines (all shown as text). */
function WatchPanel({ watch, inQuarantine }: { watch: WatchEvidence; inQuarantine: boolean }) {
  return (
    <div className="rounded-card border border-border-default p-2 text-xs space-y-1">
      <p className="text-text-primary">
        Found by the source watcher{watch.sourceId ? ` on ${watch.sourceId}` : ''}{watch.foundAt ? ` (${watch.foundAt.slice(0, 10)})` : ''}.
        {inQuarantine ? ' The file is in quarantine: nothing answers from it until you accept it.' : ' Accepted and copied to the NAS.'}
      </p>
      {watch.listingUrl && <p className="text-text-muted break-all">Listed on {watch.listingUrl}</p>}
      {watch.link
        ? <p className="text-text-primary">Proposed: this {watch.link.kind} document {watch.link.targetId} ({watch.link.rule === 'cited_number' ? 'cites its number' : watch.link.rule === 'named_instrument' ? 'names it as amended' : 'same name and authority, later date'}). Accepting marks it {watch.link.kind === 'supersedes' ? 'superseded' : 'amended'}. <span className="text-text-muted">{watch.link.evidence}</span></p>
        : <p className="text-text-muted">No link proposed: {watch.noLinkReason ?? 'none found'}. Set Supersedes / Amends below if it replaces a document.</p>}
      {watch.titlePage && (
        <details>
          <summary className="cursor-pointer text-text-muted">First lines as read (OCR / converted)</summary>
          <pre className="whitespace-pre-wrap text-[11px] text-text-muted max-h-48 overflow-auto">{watch.titlePage}</pre>
        </details>
      )}
    </div>
  )
}
