'use client'

import { ChevronLeft } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { RegisterView, RowStory, RowView } from '@/lib/coworkers/register-page'
import type { Column } from '@/lib/coworkers/register-values'

import { api, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useAct, when } from './bits'
import css from './coworkers.module.css'

type Row = Sent<RowView>
interface Shown { register: Sent<RegisterView>; rows: Row[]; found: number; pages: number }
type Cells = Row['cells']
const text = (v: Cells[number] | undefined): string => (v === null || v === undefined ? '' : String(v))
const HINT: Partial<Record<Column['kind'], string>> = { date: 'dd-mm-yyyy', money: '2,50,000', 'yes/no': 'yes or no', link: 'https://' }

/** What stands in a cell may come from a website or an email, so it is only text, and a link opens on its own. */
function Cell({ kind, value }: { kind: Column['kind']; value: Cells[number] }) {
  const words = text(value)
  if (kind === 'link' && /^https?:\/\//i.test(words)) return <a className={css.text} href={words} target="_blank" rel="noopener noreferrer"><Plain text={words.replace(/^https?:\/\//i, '').slice(0, 60)} /></a>
  return <Plain text={words} />
}

function RowForm({ columns, row, busy, onSave, onClose }: { columns: Column[]; row: Row | null; busy: boolean; onSave: (cells: string[]) => void; onClose: () => void }) {
  const [cells, setCells] = useState<string[]>(() => columns.map((_, i) => text(row?.cells[i])))
  return (
    <form aria-label={row ? `Row ${row.no}` : 'New row'} className={cn(css.card, css.wide, 'my-4 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); onSave(cells) }}>
      <div className="grid gap-3 sm:grid-cols-2">{columns.map((c, i) => <label key={c.name} className={css.label}>{c.name}<input required={c.key && columns.filter((x) => x.key).length === 1} maxLength={5000} placeholder={HINT[c.kind]} className={css.field} value={cells[i]} onChange={(e) => setCells(cells.map((x, k) => (k === i ? e.target.value : x)))} /></label>)}</div>
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={onClose}>Cancel</button></span>
    </form>
  )
}

function Story({ id, row }: { id: string; row: Row }) {
  const [story, setStory] = useState<Array<Sent<RowStory>> | null>(null)
  useEffect(() => { let over = false; api<{ value: Array<Sent<RowStory>> }>('registers', { what: 'story', id, rowId: row.id }).then((r) => { if (!over) setStory(r.value) }, () => { if (!over) setStory([]) }); return () => { over = true } }, [id, row.id])
  if (!story) return <p role="status" className={SOFT}>Opening</p>
  return <ol aria-label="What happened to it" className="flex flex-col gap-1.5 text-sm">{story.map((s, i) => <li key={i} className="break-words">{s.what} by <Plain text={s.by} />, {when(s.at)}{s.source && <span className={SOFT}> · from <Plain text={s.source} /></span>}{s.before && <span className={`block ${SOFT}`}>Before: <Plain text={s.before.map(text).filter(Boolean).join(' · ')} /></span>}</li>)}</ol>
}

/** One list: search, sort, and each row with what happened to it. */
export default function RegisterTable({ register, onBack }: { register: Sent<RegisterView>; onBack: () => void }) {
  const [ask, setAsk] = useState<{ state: 'open' | 'closed' | 'all'; words: string; sort: { column: string; down: boolean } | null; page: number }>({ state: 'open', words: '', sort: null, page: 0 })
  const [data, setData] = useState<Shown | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const [one, setOne] = useState<{ row: Row; edit: boolean } | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const turn = useRef(0)
  const load = useCallback(async () => {
    const mine = ++turn.current
    try { const r = await api<{ value: Shown }>('registers', { what: 'open', id: register.id, ...ask }); if (mine === turn.current) { setData(r.value); setLost(null) } } catch (e) { if (mine === turn.current) setLost(e instanceof Error ? e.message : 'Something went wrong.') }
  }, [register.id, ask])
  useEffect(() => { const t = setTimeout(() => void load(), ask.words ? 250 : 0); return () => clearTimeout(t) }, [load, ask.words])
  const { busy, error, act } = useAct(() => void load())
  const columns = data?.register.columns ?? register.columns
  const change = (row: Row, cells: Cells, state: Row['state']) => void act(() => api('registers', { what: 'change', id: register.id, rowId: row.id, ver: row.ver, cells, state })).then((ok) => { if (ok) setOne(null) })
  const add = (cells: string[]) => void act(() => api('registers', { what: 'add', id: register.id, columns: columns.map((c) => c.name), rows: [cells.map((c) => c.trim() || null)], press: fresh })).then((ok) => { if (ok) setFresh(null) })
  const sort = (c: string) => setAsk({ ...ask, page: 0, sort: ask.sort?.column !== c ? { column: c, down: false } : ask.sort.down ? null : { column: c, down: true } })
  return (
    <section aria-label={register.name} className="mt-4">
      <button type="button" className={cn(css.text, 'inline-flex items-center text-[13px]')} onClick={onBack}><ChevronLeft size={14} aria-hidden="true" />All lists</button>
      <h3 className="mt-1 break-words text-lg font-semibold"><Plain text={register.name} /></h3>
      <p className={SOFT}>{register.whose}{data && ` · ${data.found} ${data.found === 1 ? 'row' : 'rows'}`}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search in this list" placeholder="Search" maxLength={200} className={cn(css.field, 'min-w-0 flex-1 basis-44')} value={ask.words} onChange={(e) => setAsk({ ...ask, words: e.target.value, page: 0 })} />
        <select aria-label="Which rows" className={cn(css.field, 'w-auto')} value={ask.state} onChange={(e) => setAsk({ ...ask, state: e.target.value as typeof ask.state, page: 0 })}><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select>
        <button type="button" className={cn(css.pill, css.solid)} onClick={() => { setOne(null); setFresh(crypto.randomUUID()) }}>New row</button>
      </div>
      <Trouble words={lost ?? error} />
      {fresh && <RowForm key={fresh} columns={columns} row={null} busy={busy} onSave={add} onClose={() => setFresh(null)} />}
      {one?.edit && <RowForm key={one.row.id} columns={columns} row={one.row} busy={busy} onSave={(cells) => change(one.row, cells.map((c) => c.trim() || null), one.row.state)} onClose={() => setOne(null)} />}
      {one && !one.edit && (
        <div className={cn(css.card, css.wide, 'my-4 flex flex-col gap-3')} role="group" aria-label={`Row ${one.row.no}`}>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[9rem_1fr]">{columns.map((c, i) => <div key={c.name} className="contents"><dt className="break-words text-[13px] text-[color:var(--faint)]">{c.name}</dt><dd className="min-w-0 break-words"><Cell kind={c.kind} value={one.row.cells[i] ?? null} /></dd></div>)}</dl>
          <Story id={register.id} row={one.row} />
          <span className="flex flex-wrap gap-2"><button type="button" className={css.pill} onClick={() => setOne({ row: one.row, edit: true })}>Change</button><button type="button" className={css.pill} disabled={busy} onClick={() => change(one.row, one.row.cells, one.row.state === 'open' ? 'closed' : 'open')}>{one.row.state === 'open' ? 'Close this row' : 'Open it again'}</button><button type="button" className={css.pill} onClick={() => setOne(null)}>Back</button></span>
        </div>
      )}
      <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Rows">
        <table className={css.table}>
          <thead><tr>{columns.map((c) => <th key={c.name} scope="col" className="whitespace-nowrap pr-4 text-left" aria-sort={ask.sort?.column === c.name ? (ask.sort.down ? 'descending' : 'ascending') : undefined}><button type="button" className="font-semibold" onClick={() => sort(c.name)}>{c.name}{ask.sort?.column === c.name && <span aria-hidden="true">{ask.sort.down ? ' ↓' : ' ↑'}</span>}</button></th>)}<th><span className="sr-only">More</span></th></tr></thead>
          <tbody>{(data?.rows ?? []).map((r) => <tr key={r.id}>{columns.map((c, i) => <td key={c.name}><Cell kind={c.kind} value={r.cells[i] ?? null} /></td>)}<td><Small label={`Open row ${r.no}`} onClick={() => { setFresh(null); setOne({ row: r, edit: false }) }}>Open</Small></td></tr>)}</tbody>
        </table>
      </div>
      {data?.rows.length === 0 && <p className="mt-3 text-sm text-[color:var(--soft)]">{ask.words ? 'Nothing fits.' : 'No rows yet.'}</p>}
      {data && data.pages > 1 && <p className="mt-3 flex items-center gap-3 text-sm"><button type="button" className={css.pill} disabled={ask.page === 0} onClick={() => setAsk({ ...ask, page: ask.page - 1 })}>Before</button>{ask.page + 1} of {data.pages}<button type="button" className={css.pill} disabled={ask.page + 1 >= data.pages} onClick={() => setAsk({ ...ask, page: ask.page + 1 })}>Next</button></p>}
    </section>
  )
}
