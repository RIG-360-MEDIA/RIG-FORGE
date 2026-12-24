'use client'

import { ChevronLeft } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'

import { cn } from '@/components/ui/cn'
import type { RegisterView, RowStory, RowView } from '@/lib/coworkers/register-page'
import type { Column } from '@/lib/coworkers/register-values'

import { Sure } from './admin-bits'
import { api, type Sent } from './api'
import { Plain, SOFT, Trouble, useAct, when } from './bits'
import css from './coworkers.module.css'

type Row = Sent<RowView>
interface Shown { register: Sent<RegisterView>; rows: Row[]; found: number; pages: number }
type Cells = Row['cells']
const text = (v: Cells[number] | undefined): string => (v === null || v === undefined ? '' : String(v))
const STATES = [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']] as const
/** Numbers are compared from the right. */
const RIGHT: ReadonlyArray<Column['kind']> = ['number', 'money', 'date']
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
    <form aria-label={row ? `Row ${row.no}` : 'New row'} className={cn(css.card, css.wide, row === null && 'mt-4', 'flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); onSave(cells) }}>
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

interface OpenedProps { id: string; columns: Column[]; row: Row; busy: boolean; onChange: () => void; onTurn: () => void; onDelete: () => void; onClose: () => void }
/** One row in full, right below its line. */
function Opened({ id, columns, row, busy, onChange, onTurn, onDelete, onClose }: OpenedProps) {
  return (
    <div className={cn(css.card, css.wide, 'flex flex-col gap-3')} role="group" aria-label={`Row ${row.no}`}>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[9rem_1fr]">{columns.map((c, i) => <div key={c.name} className="contents"><dt className="break-words text-[13px] text-[color:var(--faint)]">{c.name}</dt><dd className="min-w-0 break-words"><Cell kind={c.kind} value={row.cells[i] ?? null} />{text(row.cells[i]) === '' && <span className="text-[color:var(--faint)]">empty</span>}</dd></div>)}</dl>
      <Story id={id} row={row} />
      <span className="flex flex-wrap gap-2"><button type="button" className={css.pill} onClick={onChange}>Change</button><button type="button" className={css.pill} disabled={busy} onClick={onTurn}>{row.state === 'open' ? 'Close this row' : 'Open it again'}</button><button type="button" className={css.pill} onClick={onClose}>Back</button></span>
      <div><Sure danger name="Delete this row and its history" sure="Delete this row and all that ever stood in it for good? It cannot be taken back." yes="Delete it" busy={busy} onYes={onDelete} /></div>
    </div>
  )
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
  const drop = (row: Row) => void act(() => api('registers', { what: 'delete-row', id: register.id, rowId: row.id, ver: row.ver })).then((ok) => { if (ok) setOne(null) })
  const toggle = (row: Row) => { setFresh(null); setOne(one?.row.id === row.id ? null : { row, edit: false }) }
  /** Anywhere on the row, but not on a link in it, and not when somebody marks words to copy them. */
  const press = (e: MouseEvent, row: Row) => { if (!(e.target as HTMLElement).closest('a, button') && !window.getSelection()?.toString()) toggle(row) }
  const sort = (c: string) => setAsk({ ...ask, page: 0, sort: ask.sort?.column !== c ? { column: c, down: false } : ask.sort.down ? null : { column: c, down: true } })
  return (
    <section aria-label={register.name} className="mt-4">
      <button type="button" className={cn(css.text, 'inline-flex items-center text-[13px]')} onClick={onBack}><ChevronLeft size={14} aria-hidden="true" />All lists</button>
      <h3 className="mt-1 break-words text-lg font-semibold"><Plain text={register.name} /></h3>
      <p className={SOFT}>{register.whose}{data && ` · ${data.found} ${data.found === 1 ? 'row' : 'rows'}`}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search in this list" placeholder="Search" maxLength={200} className={cn(css.field, 'min-w-0 flex-1 basis-44')} value={ask.words} onChange={(e) => setAsk({ ...ask, words: e.target.value, page: 0 })} />
        <span role="group" aria-label="Which rows" className="flex gap-1.5">{STATES.map(([id, name]) => <button key={id} type="button" aria-pressed={ask.state === id} className={css.chip} onClick={() => { setOne(null); setAsk({ ...ask, state: id, page: 0 }) }}>{name}</button>)}</span>
        <button type="button" className={cn(css.pill, css.solid)} onClick={() => { setOne(null); setFresh(crypto.randomUUID()) }}>New row</button>
      </div>
      <Trouble words={lost ?? error} />
      {fresh && <RowForm key={fresh} columns={columns} row={null} busy={busy} onSave={add} onClose={() => setFresh(null)} />}
      {data && data.rows.length > 0 && (
        <div className={css.rows} tabIndex={0} role="region" aria-label="Rows">
          <table className={css.list}>
            <thead><tr>{columns.map((c) => <th key={c.name} scope="col" className={cn(RIGHT.includes(c.kind) && css.right)} aria-sort={ask.sort?.column === c.name ? (ask.sort.down ? 'descending' : 'ascending') : undefined}><button type="button" onClick={() => sort(c.name)}>{c.name}{ask.sort?.column === c.name && <span aria-hidden="true">{ask.sort.down ? ' ↓' : ' ↑'}</span>}</button></th>)}</tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <Fragment key={r.id}>
                  <tr className={css.line} data-open={one?.row.id === r.id} onClick={(e) => press(e, r)}>
                    {columns.map((c, i) => <td key={c.name} className={cn(RIGHT.includes(c.kind) && css.right)}><Cell kind={c.kind} value={r.cells[i] ?? null} />{i === 0 && <button type="button" className="sr-only" aria-expanded={one?.row.id === r.id} onClick={() => toggle(r)}>Open row {r.no}</button>}</td>)}
                  </tr>
                  {one?.row.id === r.id && <tr><td className={css.inside} colSpan={columns.length}><div>{one.edit ? <RowForm columns={columns} row={one.row} busy={busy} onSave={(cells) => change(one.row, cells.map((c) => c.trim() || null), one.row.state)} onClose={() => setOne(null)} /> : <Opened id={register.id} columns={columns} row={one.row} busy={busy} onChange={() => setOne({ row: one.row, edit: true })} onTurn={() => change(one.row, one.row.cells, one.row.state === 'open' ? 'closed' : 'open')} onDelete={() => drop(one.row)} onClose={() => setOne(null)} />}</div></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.rows.length === 0 && !fresh && <p className="mt-8 text-center text-[color:var(--soft)]">{ask.words ? 'Nothing fits.' : data.register.open + data.register.closed === 0 ? 'No rows yet. Put in the first one, or ask a coworker to fill it.' : ask.state === 'closed' ? 'No row is closed.' : 'Every row is closed.'}</p>}
      {data && data.pages > 1 && <p className="mt-3 flex items-center gap-3 text-sm"><button type="button" className={css.pill} disabled={ask.page === 0} onClick={() => setAsk({ ...ask, page: ask.page - 1 })}>Before</button>{ask.page + 1} of {data.pages}<button type="button" className={css.pill} disabled={ask.page + 1 >= data.pages} onClick={() => setAsk({ ...ask, page: ask.page + 1 })}>Next</button></p>}
    </section>
  )
}
