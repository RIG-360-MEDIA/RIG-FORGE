'use client'

import { Download, PencilLine, X } from 'lucide-react'
import { type MouseEvent, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { FileLook as Look } from '@/lib/coworkers/file-view'

import { api, ApiError, type JobFile, type Sent } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'
import { linkTo, sizeOf } from './FileCard'
import MarkList from './MarkList'
import { columnName, type Mark, MOST_MARKS, type Place, roundOf, written } from './marks'

const AGAIN_MS = 800
const TRIES = 75
const PICTURE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg' }

/** While marking: the marks so far, and what to do with a new place. Null when only looking. */
type Marking = { marks: readonly Mark[]; onPlace: (p: Place) => void } | null
const numbersAt = (m: Marking, fits: (p: Place) => boolean): string => (m?.marks ?? []).flatMap((x, i) => (fits(x.at) ? [String(i + 1)] : [])).join(' ')

/** Asks until the worker has taken the words out of the file, for about a minute. */
function useLook(id: string): { look: Sent<Look> | null; error: string | null } {
  const [look, setLook] = useState<Sent<Look> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let over = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async (left: number) => {
      try {
        const l = await api<Sent<Look>>(`files/${encodeURIComponent(id)}/view`)
        if (over) return
        if (l.ready) setLook(l)
        else if (left > 0) timer = setTimeout(() => void ask(left - 1), AGAIN_MS)
        else setError('This takes longer than usual. Download it, or try again later.')
      } catch (e) {
        if (!over) setError(e instanceof ApiError ? e.message : 'Something went wrong.')
      }
    }
    void ask(TRIES)
    return () => { over = true; clearTimeout(timer) }
  }, [id])
  return { look, error }
}

/** The bytes come as a download, so the page gives the picture its own short-lived address. Nothing in it can run. */
function Picture({ look, marking }: { look: Sent<Look>; marking: Marking }) {
  const [src, setSrc] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    let made: string | null = null
    let over = false
    void fetch(linkTo(look.id), { credentials: 'include' }).then(async (r) => {
      if (!r.ok) throw new Error('no file')
      const blob = new Blob([await r.arrayBuffer()], { type: PICTURE[look.type] })
      if (over) return
      made = URL.createObjectURL(blob)
      setSrc(made)
    }).catch(() => setBad(true))
    return () => { over = true; if (made) URL.revokeObjectURL(made) }
  }, [look.id, look.type])
  if (bad) return <p role="alert">This picture could not be shown.</p>
  if (!src) return <p role="status">Opening</p>
  // eslint-disable-next-line @next/next/no-img-element -- a private picture from memory; the image service must not see it
  const img = <img src={src} alt={look.name} className={cn('max-w-full rounded-xl object-contain', marking ? 'max-h-[50dvh]' : 'mx-auto max-h-[70dvh]')} onError={() => setBad(true)} />
  if (!marking) return img
  const place = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    // Enter on the keyboard has no place: the mark goes to the middle, and the words say where.
    marking.onPlace(e.detail === 0 ? { kind: 'spot', x: 50, y: 50 } : { kind: 'spot', x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 })
  }
  return (
    <div className="flex justify-center">
      <button type="button" className={css.canvas} aria-label="Mark a place on the picture" onClick={place}>
        {img}
        {marking.marks.map((m, i) => m.at.kind === 'spot' && <span key={m.id} aria-hidden="true" className={cn(css.number, css.onPicture)} style={{ left: `${m.at.x}%`, top: `${m.at.y}%` }}>{i + 1}</span>)}
      </button>
    </div>
  )
}

function Table({ sheets, marking }: { sheets: NonNullable<Look['sheets']>; marking: Marking }) {
  const [at, setAt] = useState(0)
  const sheet = sheets[at]
  const wide = Math.max(0, ...(sheet?.rows.map((r) => r.length) ?? []))
  const cell = (x: number, y: number, now: string) => {
    if (!marking || !sheet) return <Plain text={now} />
    const n = numbersAt(marking, (p) => p.kind === 'cell' && p.sheet === sheet.name && p.x === x && p.y === y)
    return <button type="button" className={css.spot} aria-label={`Mark ${columnName(x)}${y + 1}${now ? `, ${now}` : ''}`} onClick={() => marking.onPlace({ kind: 'cell', sheet: sheet.name, x, y, now })}>{n && <span className={css.number}>{n}</span>}<Plain text={now || ' '} /></button>
  }
  return (
    <>
      {sheets.length > 1 && <div role="group" aria-label="Sheets" className="mb-3 flex flex-wrap gap-1.5">{sheets.map((s, i) => <button key={i} type="button" className={css.chip} aria-pressed={i === at} onClick={() => setAt(i)}><Plain text={s.name} /></button>)}</div>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={sheet?.name || 'Table'}>
        <table className={css.table}><tbody>{sheet?.rows.map((r, y) => <tr key={y}>{Array.from({ length: wide }, (_, x) => <td key={x}>{cell(x, y, r[x] ?? '')}</td>)}</tr>)}</tbody></table>
      </div>
      {sheet?.more && <p className="mt-3 text-[13px] text-[color:var(--soft)]">Only the first part is shown. Download it to see all.</p>}
    </>
  )
}

/** Each line can be marked. */
function Lines({ text, marking }: { text: string; marking: NonNullable<Marking> }) {
  return <>{text.split('\n').map((l, i) => {
    if (l.trim() === '') return <div key={i} className="h-3" />
    const n = numbersAt(marking, (p) => p.kind === 'line' && p.line === i + 1)
    return <button key={i} type="button" className={css.spot} aria-label={`Mark line ${i + 1}: ${l.slice(0, 80)}`} onClick={() => marking.onPlace({ kind: 'line', line: i + 1, begins: l })}>{n && <span className={css.number}>{n}</span>}<Plain text={l} /></button>
  })}</>
}

function Inside({ look, marking }: { look: Sent<Look>; marking: Marking }) {
  if (PICTURE[look.type]) return <Picture look={look} marking={marking} />
  if (look.sheets) return <Table sheets={look.sheets} marking={marking} />
  if (look.text) {
    return (
      <>
        {look.type !== 'txt' && look.type !== 'md' && <p className="mb-3 text-[13px] text-[color:var(--soft)]">These are its words. Download it to see how it looks.</p>}
        <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{marking ? <Lines text={look.text} marking={marking} /> : <Plain text={look.text} />}</div>
        {look.more && <p className="mt-3 text-[13px] text-[color:var(--soft)]">Only the first part is shown. Download it to see all.</p>}
      </>
    )
  }
  return <p className="text-[color:var(--soft)]">{look.why ?? 'There are no words in this file.'} Download it to see it.</p>
}

/** `job`: the talk it belongs to, when that is open: then notes can be sent to its coworker. */
interface FileLookProps { file: JobFile; job: { id: string; twin: boolean } | null; onSent: () => void; onClose: () => void }

/** A file, looked at inside the page: before it is saved or sent, and without a program on this PC. */
export default function FileLook({ file, job, onSent, onClose }: FileLookProps) {
  const box = useRef<HTMLDialogElement>(null)
  const { look, error } = useLook(file.id)
  useEffect(() => { box.current?.showModal() }, [])
  const [marks, setMarks] = useState<readonly Mark[] | null>(null)
  const count = useRef(0)
  const { busy, error: notSent, act } = useAct(() => {})
  const canMark = job !== null && look !== null
  const add = (at: Place) => setMarks((all) => (all && all.length < MOST_MARKS ? [...all, { id: ++count.current, at, note: '' }] : all))
  const close = () => { if (written(marks ?? []).length === 0 || window.confirm('Close and lose your notes?')) box.current?.close() }
  const send = async () => {
    if (await act(() => api(`jobs/${encodeURIComponent(job!.id)}/say`, { text: roundOf(file, file.source === 'coworker', job!.twin, marks ?? []), askThem: true }))) { onSent(); box.current?.close() }
  }
  return (
    <dialog ref={box} aria-label={file.name} className={css.look} onClose={onClose} onCancel={(e) => { e.preventDefault(); close() }} onClick={(e) => { if (e.target === box.current) close() }}>
      <div className={css.lookIn}>
        <header className="flex items-center gap-3 border-b border-[color:var(--line)] px-5 py-3.5">
          <span className="min-w-0 flex-1"><strong className="block truncate font-semibold"><Plain text={file.name} /></strong><span className="text-xs text-[color:var(--soft)]">{sizeOf(file.size)}</span></span>
          {canMark && <button type="button" className={cn(css.pill, marks && css.solid)} aria-pressed={marks !== null} onClick={() => setMarks(marks ? (written(marks).length === 0 ? null : marks) : [])}><PencilLine size={15} aria-hidden="true" />Mark</button>}
          <a className={css.round} href={linkTo(file.id)} download={file.name} aria-label={`Download ${file.name}`}><Download size={17} aria-hidden="true" /></a>
          <button type="button" className={css.round} aria-label="Close" onClick={close}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {error ? <p role="alert" className="text-[color:var(--bad)]">{error}</p> : look ? <Inside look={look} marking={marks && { marks, onPlace: add }} /> : <p role="status" className="text-[color:var(--soft)]">Opening. This can take a moment.</p>}
          {(look?.notes.length ?? 0) > 0 && <ul className="mt-4 text-[13px] text-[color:var(--soft)]">{look!.notes.map((n) => <li key={n}><Plain text={n} /></li>)}</ul>}
        </div>
        {notSent && <p role="alert" className="px-5 pt-3 text-sm text-[color:var(--bad)]">{notSent}</p>}
        {marks && <MarkList marks={marks} busy={busy} ready={written(marks).length} onNote={(id, note) => setMarks(marks.map((m) => (m.id === id ? { ...m, note } : m)))} onRemove={(id) => setMarks(marks.filter((m) => m.id !== id))} onWhole={() => add({ kind: 'whole' })} onSend={() => void send()} />}
      </div>
    </dialog>
  )
}
