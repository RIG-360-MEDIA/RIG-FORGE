'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'

import DrawingImportPanel from '@/components/projects/detail/DrawingImportPanel'
import {
  PURPOSES, PURPOSE_LABEL, SHEET_STATUSES, SHEET_STATUS_LABEL, buildMatrix, compareRevisions,
  type ItemIn, type Purpose, type RevisionRow, type SheetIn, type SheetStatus, type TransmittalIn,
} from '@/lib/drawings/rules'

interface Sheet { id: string; number: string; title: string; discipline: string | null; currentRevision: string | null; status: SheetStatus; nasPath: string | null }
interface Revision { id: string; sheetId: string; code: string; date: string; description: string | null }
interface Transmittal { id: string; number: string; date: string; toName: string; toCompany: string | null; purpose: Purpose; note: string | null; acknowledgedOn: string | null }
interface Item { transmittalId: string; sheetId: string; revision: string }
interface Register { sheets: Sheet[]; revisions: Revision[]; transmittals: Transmittal[]; items: Item[] }

const day = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`)
const short = (s: string) => day(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' })
const todayIso = () => new Date().toISOString().slice(0, 10)
const PURPOSE_MARK: Record<Purpose, string> = { for_approval: 'APP', for_construction: 'GFC', for_information: 'INFO', for_tender: 'TDR' }

const input = 'w-full bg-surface-raised border border-border-default rounded-card px-2 py-1 text-xs text-text-primary'
const btn = 'h-7 px-3 rounded-card border border-border-default text-[10px] font-mono uppercase tracking-widest text-text-secondary hover:text-text-primary disabled:opacity-40'
const solid = 'h-7 px-3 rounded-card bg-text-primary text-surface text-[10px] font-mono uppercase tracking-widest disabled:opacity-40'

async function send(url: string, method: string, body: unknown): Promise<{ data?: unknown; error?: string }> {
  const r = await fetch(url, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json()).catch(() => null)
  return r ?? { error: 'Network error' }
}

/**
 * The drawing issue sheet: sheets down the side, transmittals across the top,
 * the revision each one carried in the cell. A revision that was already
 * superseded when it went out is struck through in red. On the right, what
 * each recipient holds now: solid when it is the latest, amber when it is not.
 * A new transmittal is a new column: tick the sheets, it is numbered on save.
 */
export default function DrawingsTab({ projectId }: { projectId: string }) {
  const [reg, setReg] = useState<Register | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'none' | 'sheet' | 'import'>('none')
  const [openSheet, setOpenSheet] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ date: string; toName: string; toCompany: string; purpose: Purpose; note: string; picks: Record<string, string> } | null>(null)
  const base = `/api/projects/${projectId}/drawings`

  const load = useCallback(async () => {
    const r = await fetch(base, { credentials: 'include' }).then((x) => x.json()).catch(() => null)
    if (!r || r.error) { setError(r?.error ?? 'Could not load the drawing register'); setReg({ sheets: [], revisions: [], transmittals: [], items: [] }); return }
    setReg(r.data)
  }, [base])
  useEffect(() => { void load() }, [load])

  const m = useMemo(() => {
    if (!reg) return null
    const revs: RevisionRow[] = reg.revisions.map((r) => ({ sheetId: r.sheetId, code: r.code, date: day(r.date) }))
    const tr: TransmittalIn[] = reg.transmittals.map((t) => ({ ...t, date: day(t.date), acknowledgedOn: t.acknowledgedOn ? day(t.acknowledgedOn) : null }))
    return buildMatrix(reg.sheets as SheetIn[], revs, tr, reg.items as ItemIn[])
  }, [reg])
  const revsOf = useCallback((sheetId: string) => (reg?.revisions ?? []).filter((r) => r.sheetId === sheetId)
    .sort((a, b) => compareRevisions(b.code, a.code) ?? b.date.localeCompare(a.date)), [reg])

  async function act(p: Promise<{ error?: string }>, after?: () => void) {
    setBusy(true); setError(null)
    const r = await p
    setBusy(false)
    if (r.error) { setError(r.error); return }
    after?.(); void load()
  }

  function startTransmittal() {
    setDraft({ date: todayIso(), toName: '', toCompany: '', purpose: 'for_approval', note: '', picks: {} })
  }
  function saveTransmittal() {
    if (!draft) return
    const items = Object.entries(draft.picks).map(([sheetId, revision]) => ({ sheetId, revision }))
    void act(send(`${base}/transmittals`, 'POST', { date: draft.date, toName: draft.toName, toCompany: draft.toCompany || null, purpose: draft.purpose, note: draft.note || null, items }), () => setDraft(null))
  }

  if (!reg || !m) return <p className="text-xs text-text-secondary">Loading the drawing register…</p>
  const summary = [
    `${m.rows.length} sheet${m.rows.length === 1 ? '' : 's'}`,
    `${m.columns.length} transmittal${m.columns.length === 1 ? '' : 's'}`,
    m.supersededSent > 0 && `${m.supersededSent} superseded revision${m.supersededSent === 1 ? '' : 's'} sent`,
    m.neverIssued > 0 && `${m.neverIssued} never issued`,
    m.staleHoldings > 0 && `${m.staleHoldings} held out of date`,
  ].filter(Boolean).join(' · ')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="text-sm text-text-primary">{m.rows.length === 0 ? 'No sheets in this register yet.' : summary}</p>
        <div className="flex gap-2">
          <button className={btn} onClick={() => setPanel(panel === 'import' ? 'none' : 'import')}>From a NAS folder</button>
          <button className={btn} onClick={() => setPanel(panel === 'sheet' ? 'none' : 'sheet')}>Add a sheet</button>
          {m.rows.length > 0 && !draft && <button className={btn} onClick={startTransmittal}>New transmittal</button>}
        </div>
      </div>
      {error && <p className="text-xs text-status-danger">{error}</p>}
      {panel === 'import' && <DrawingImportPanel projectId={projectId} onDone={() => void load()} />}
      {panel === 'sheet' && <SheetForm busy={busy} onSave={(b) => void act(send(base, 'POST', b), () => setPanel('none'))} onCancel={() => setPanel('none')} />}

      {m.rows.length > 0 && (
        <div className="overflow-x-auto border border-border-default rounded-card">
          <table className="border-collapse text-xs">
            <thead>
              <tr className="align-bottom">
                <th className="sticky left-0 z-10 bg-surface-base text-left font-normal px-2 py-1 min-w-[14rem] border-b border-border-strong">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-text-muted">sheet · latest</span>
                </th>
                {m.columns.map((t) => (
                  <th key={t.id} className="font-normal border-l border-b border-border-default border-b-border-strong px-1 pb-1 w-12">
                    <div className="h-28 flex items-end justify-center">
                      <span className="[writing-mode:vertical-rl] rotate-180 text-left leading-tight" title={`${t.number} · ${PURPOSE_LABEL[t.purpose]} · ${t.toName}${t.toCompany ? `, ${t.toCompany}` : ''}${t.acknowledgedOn ? ` · acknowledged ${short(t.acknowledgedOn.toISOString())}` : ' · not acknowledged'}`}>
                        <span className="font-mono text-text-primary">{t.number}</span>{' '}
                        <span className="text-text-secondary">{t.toCompany || t.toName}</span>
                      </span>
                    </div>
                    <div className="font-mono text-[9px] text-text-muted leading-tight">{short(t.date.toISOString())}</div>
                    <div className="font-mono text-[9px] text-text-secondary leading-tight">{PURPOSE_MARK[t.purpose]}{t.acknowledgedOn ? ' ✓' : ''}</div>
                  </th>
                ))}
                {draft && (
                  <th className="font-normal border-l-2 border-b border-text-primary border-b-border-strong px-2 pb-1 min-w-[12rem] text-left space-y-1 align-bottom">
                    <span className="block text-[10px] font-mono uppercase tracking-widest text-text-muted">new transmittal</span>
                    <input className={input} placeholder="To (name)" value={draft.toName} onChange={(e) => setDraft({ ...draft, toName: e.target.value })} />
                    <input className={input} placeholder="Company / authority" value={draft.toCompany} onChange={(e) => setDraft({ ...draft, toCompany: e.target.value })} />
                    <div className="flex gap-1">
                      <select className={input} value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value as Purpose })}>{PURPOSES.map((p) => <option key={p} value={p}>{PURPOSE_LABEL[p]}</option>)}</select>
                      <input type="date" className={input} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
                    </div>
                  </th>
                )}
                {m.recipients.map((r) => (
                  <th key={r.key} className="font-normal border-l border-b border-border-default border-b-border-strong px-1 pb-1 w-10 bg-surface-raised">
                    <div className="h-28 flex items-end justify-center"><span className="[writing-mode:vertical-rl] rotate-180 text-text-secondary">{r.label} holds</span></div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.rows.map((row) => {
                const s = row.sheet as Sheet & SheetIn
                const full = reg.sheets.find((x) => x.id === s.id)!
                const dead = s.status === 'void' || s.status === 'superseded'
                const holds = Object.fromEntries(row.holdings.map((h) => [h.recipient, h]))
                return (
                  <Fragment key={s.id}>
                    <tr className={`border-t border-border-default ${dead ? 'opacity-50' : ''}`}>
                      <td className="sticky left-0 z-10 bg-surface-base px-2 py-1">
                        <button className="w-full text-left flex items-baseline gap-2 hover:underline" onClick={() => setOpenSheet(openSheet === s.id ? null : s.id)}>
                          <span className="font-mono text-text-primary w-16 shrink-0">{s.number}</span>
                          <span className={`truncate max-w-[14rem] ${row.neverIssued && !dead ? 'text-text-secondary italic' : 'text-text-primary'}`} title={row.neverIssued ? 'never issued' : full.title}>{full.title}</span>
                          <span className="ml-auto font-mono text-text-primary">{row.latest ?? '–'}</span>
                        </button>
                      </td>
                      {m.columns.map((t) => {
                        const c = row.cells[t.id]
                        if (!c) return <td key={t.id} className="border-l border-border-default text-center text-text-muted/40">·</td>
                        const isLatest = row.latest !== null && c.revision === row.latest
                        return (
                          <td key={t.id} className={`border-l border-border-default text-center font-mono ${c.superseded ? 'bg-status-danger/10 text-status-danger line-through' : isLatest ? 'text-text-primary font-semibold' : 'text-text-secondary'}`}
                            title={c.superseded ? `${c.revision} sent while ${c.latestThen} was current` : `${c.revision} sent ${short(t.date.toISOString())}`}>{c.revision}</td>
                        )
                      })}
                      {draft && (
                        <td className="border-l-2 border-text-primary px-2">
                          {!dead && (row.latest || revsOf(s.id).length > 0) ? (
                            <label className="flex items-center gap-2">
                              <input type="checkbox" checked={s.id in draft.picks} onChange={(e) => {
                                const picks = { ...draft.picks }
                                if (e.target.checked) picks[s.id] = row.latest ?? revsOf(s.id)[0].code
                                else delete picks[s.id]
                                setDraft({ ...draft, picks })
                              }} />
                              {s.id in draft.picks && (
                                <select className="bg-transparent font-mono text-xs text-text-primary" value={draft.picks[s.id]} onChange={(e) => setDraft({ ...draft, picks: { ...draft.picks, [s.id]: e.target.value } })}>
                                  {revsOf(s.id).map((r) => <option key={r.id} value={r.code}>{r.code}{r.code !== row.latest ? ' (old)' : ''}</option>)}
                                  {revsOf(s.id).length === 0 && row.latest && <option value={row.latest}>{row.latest}</option>}
                                </select>
                              )}
                            </label>
                          ) : <span className="text-[10px] text-text-muted">{dead ? SHEET_STATUS_LABEL[s.status].toLowerCase() : 'no revision yet'}</span>}
                        </td>
                      )}
                      {m.recipients.map((r) => {
                        const h = holds[r.key]
                        return (
                          <td key={r.key} className="border-l border-border-default bg-surface-raised text-center px-1">
                            {h && <span className={`inline-block min-w-[2rem] rounded-sm px-1 font-mono text-[10px] ${h.current ? 'bg-status-success/15 text-text-primary' : 'border border-status-warning text-status-warning'}`}
                              title={h.current ? `${r.label} has the latest (${h.revision})` : `${r.label} has ${h.revision}; latest is ${row.latest}`}>{h.revision}</span>}
                          </td>
                        )
                      })}
                    </tr>
                    {openSheet === s.id && (
                      <tr><td colSpan={1 + m.columns.length + (draft ? 1 : 0) + m.recipients.length} className="p-2 bg-surface-raised">
                        <SheetDetail sheet={full} revisions={revsOf(s.id)} busy={busy}
                          onSave={(b) => void act(send(`${base}/sheets/${s.id}`, 'PUT', b))}
                          onRevision={(b) => void act(send(`${base}/sheets/${s.id}/revisions`, 'POST', b))} />
                      </td></tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} max-w-md`} placeholder="Note on the transmittal (optional)" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          <button className={solid} disabled={busy || !draft.toName.trim() || Object.keys(draft.picks).length === 0} onClick={saveTransmittal}>
            {busy ? 'Saving' : `Send ${Object.keys(draft.picks).length} sheet${Object.keys(draft.picks).length === 1 ? '' : 's'}`}
          </button>
          <button className={btn} onClick={() => setDraft(null)}>Cancel</button>
          <span className="text-[10px] text-text-muted">Numbered on save; a transmittal is a permanent record.</span>
        </div>
      )}
      {m.columns.length > 0 && <Acknowledge transmittals={reg.transmittals} busy={busy} onAck={(id, on) => void act(send(`${base}/transmittals/${id}`, 'PATCH', { acknowledgedOn: on }))} />}
      {m.rows.length > 0 && <p className="text-[10px] font-mono text-text-muted">cell: revision sent · bold: the latest · red struck: already superseded when sent · right: what each recipient holds (green latest, amber out of date) · APP/GFC/INFO/TDR: purpose · ✓ acknowledged</p>}
    </div>
  )
}

type SheetBody = { number: string; title: string; discipline: string; status: SheetStatus; nasPath: string; revision?: { code: string; date: string } }

function SheetForm({ busy, onSave, onCancel, initial }: { busy: boolean; onSave: (b: SheetBody) => void; onCancel?: () => void; initial?: Sheet }) {
  const [b, setB] = useState<SheetBody>({ number: initial?.number ?? '', title: initial?.title ?? '', discipline: initial?.discipline ?? '', status: initial?.status ?? 'wip', nasPath: initial?.nasPath ?? '' })
  const [rev, setRev] = useState({ code: 'R0', date: todayIso() })
  const set = (k: keyof SheetBody) => (e: { target: { value: string } }) => setB({ ...b, [k]: e.target.value })
  return (
    <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs items-end">
      <label className="space-y-0.5"><span className="text-text-muted">Number</span><input className={`${input} font-mono`} value={b.number} onChange={set('number')} placeholder="A-101" /></label>
      <label className="space-y-0.5 md:col-span-2"><span className="text-text-muted">Title</span><input className={input} value={b.title} onChange={set('title')} placeholder="Ground floor plan" /></label>
      <label className="space-y-0.5"><span className="text-text-muted">Discipline</span><input className={input} value={b.discipline} onChange={set('discipline')} placeholder="from the number" /></label>
      <label className="space-y-0.5"><span className="text-text-muted">Status</span>
        <select className={input} value={b.status} onChange={set('status')}>{SHEET_STATUSES.map((s) => <option key={s} value={s}>{SHEET_STATUS_LABEL[s]}</option>)}</select></label>
      <label className="space-y-0.5"><span className="text-text-muted">NAS file</span><input className={`${input} font-mono`} value={b.nasPath} onChange={set('nasPath')} placeholder="/path/file.pdf" /></label>
      {!initial && <>
        <label className="space-y-0.5"><span className="text-text-muted">First revision</span><input className={`${input} font-mono`} value={rev.code} onChange={(e) => setRev({ ...rev, code: e.target.value })} /></label>
        <label className="space-y-0.5"><span className="text-text-muted">dated</span><input type="date" className={input} value={rev.date} onChange={(e) => setRev({ ...rev, date: e.target.value })} /></label>
      </>}
      <div className="flex gap-2 md:col-span-2">
        <button className={solid} disabled={busy} onClick={() => onSave({ ...b, ...(initial ? {} : { revision: rev }) })}>{busy ? 'Saving' : 'Save sheet'}</button>
        {onCancel && <button className={btn} onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}

function SheetDetail({ sheet, revisions, busy, onSave, onRevision }: { sheet: Sheet; revisions: Revision[]; busy: boolean; onSave: (b: SheetBody) => void; onRevision: (b: { code: string; date: string; description: string }) => void }) {
  const [rev, setRev] = useState({ code: '', date: todayIso(), description: '' })
  return (
    <div className="space-y-3">
      <SheetForm initial={sheet} busy={busy} onSave={onSave} />
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <ol className="flex gap-3 font-mono text-[11px]">
          {[...revisions].reverse().map((r) => <li key={r.id} title={r.description ?? ''}><span className="text-text-primary">{r.code}</span> <span className="text-text-muted">{short(r.date)}</span></li>)}
        </ol>
        <input className={`${input} w-16 font-mono`} placeholder="R3" value={rev.code} onChange={(e) => setRev({ ...rev, code: e.target.value })} />
        <input type="date" className={`${input} w-36`} value={rev.date} onChange={(e) => setRev({ ...rev, date: e.target.value })} />
        <input className={`${input} w-64`} placeholder="What changed" value={rev.description} onChange={(e) => setRev({ ...rev, description: e.target.value })} />
        <button className={btn} disabled={busy || !rev.code.trim()} onClick={() => onRevision(rev)}>Add revision</button>
      </div>
    </div>
  )
}

function Acknowledge({ transmittals, busy, onAck }: { transmittals: Transmittal[]; busy: boolean; onAck: (id: string, on: string | null) => void }) {
  const open = transmittals.filter((t) => !t.acknowledgedOn)
  if (open.length === 0) return null
  return (
    <p className="text-[11px] text-text-secondary flex flex-wrap gap-x-3 gap-y-1 items-center">
      <span>Awaiting acknowledgement:</span>
      {open.map((t) => (
        <button key={t.id} disabled={busy} className="font-mono text-text-primary hover:underline disabled:opacity-40" title="Mark acknowledged today" onClick={() => onAck(t.id, todayIso())}>{t.number} ✓</button>
      ))}
    </p>
  )
}
