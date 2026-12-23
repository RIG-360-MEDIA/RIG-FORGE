'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import { labelOf } from '@/lib/coworkers/visible'

import { api, sayYes, type JobFile, type Waiting } from './api'
import { Plain, useAct, useReady } from './bits'
import css from './coworkers.module.css'
import FileCard from './FileCard'
import Warnings from './Warnings'

const VERB: Record<string, string> = { S: 'Send it', X: 'Delete it', C: 'Do it', D: 'Save it', R: 'Open it' }

/** A thing with only an id and a name reads as its name. */
const named = (v: unknown): { id: string; name: string } | null => {
  if (!v || typeof v !== 'object' || Object.keys(v).length !== 2) return null
  const { id, name } = v as Record<string, unknown>
  return typeof id === 'string' && typeof name === 'string' ? { id, name } : null
}

/** The database keeps the parts in no useful order. People read who, then what about, then the text. */
const FIRST = ['to', 'cc', 'bcc', 'subject', 'title', 'name', 'date', 'start', 'end']
const LAST = ['text', 'body', 'message', 'files']
const rank = (k: string): number => (FIRST.includes(k) ? FIRST.indexOf(k) : LAST.includes(k) ? 100 + LAST.indexOf(k) : 50)
const isEmpty = (v: unknown): boolean => v === null || v === '' || (Array.isArray(v) && v.length === 0)
const isPlain = (v: unknown): boolean => v !== null && (typeof v !== 'object' || named(v) !== null)

/** Shows everything a yes covers, in full, never cut and never inside a scrolling box: the buttons come after all of it. */
function Details({ value, inside = false }: { value: unknown; inside?: boolean }) {
  if (Array.isArray(value) && value.length === 1 && isPlain(value[0])) return <Details value={value[0]} inside />
  if (Array.isArray(value) && value.length > 0) {
    return <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm marker:text-[color:var(--faint)]">{value.map((v, i) => <li key={i}><Details value={v} inside /></li>)}</ol>
  }
  const ref = named(value)
  if (ref) return <span className="break-words text-sm"><Plain text={ref.name} /> <span className="text-xs text-[color:var(--faint)]">(id <Plain text={ref.id} />)</span></span>
  if (value === null || (Array.isArray(value) && value.length === 0)) return <span className="text-sm text-[color:var(--faint)]">(none)</span>
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const all = Object.entries(value).sort(([a], [b]) => rank(a) - rank(b))
    const empty = all.filter(([, v]) => isEmpty(v)).map(([k]) => labelOf(k))
    return (
      <dl className={inside ? 'flex flex-col gap-1.5 pt-1' : 'flex flex-col gap-1.5'}>
        {all.filter(([, v]) => !isEmpty(v)).map(([k, v]) => {
          const group = v !== null && typeof v === 'object' && !Array.isArray(v) && !named(v)
          return (
            <div key={k} className={group ? 'pt-1' : 'grid gap-x-4 sm:grid-cols-[7.5rem_1fr]'}>
              <dt className="min-w-0 break-words text-[13px] text-[color:var(--faint)] sm:pt-px"><Plain text={labelOf(k)} /></dt>
              <dd className="min-w-0"><Details value={v} inside /></dd>
            </div>
          )
        })}
        {empty.length > 0 && <div className="text-[13px] text-[color:var(--faint)]"><dt className="inline">Left empty: </dt><dd className="inline"><Plain text={empty.join(', ')} /></dd></div>}
      </dl>
    )
  }
  if (value === '') return <span className="text-sm text-[color:var(--faint)]">(empty)</span>
  return <span className="whitespace-pre-wrap break-words text-sm"><Plain text={typeof value === 'string' ? value : JSON.stringify(value)} /></span>
}

interface YesProps { card: Waiting; hasDevice: boolean; onDone: () => void; onAddDevice: () => void; onFile: (f: JobFile) => void }
/** Room for the words around it: a no carries 2,000 characters. */
const MOST_TEXT = 1800
const NEW_TEXT = 'Use exactly this text instead, and change nothing else:\n'

/** A yes to one action: what to check first, then all of it, then the buttons. */
export default function YesCard({ card, hasDevice, onDone, onAddDevice, onFile }: YesProps) {
  const { busy, error, act } = useAct(onDone)
  const ready = useReady()
  const [no, setNo] = useState<{ words: string; text: boolean } | null>(null)
  const blocked = card.needsDevice && !hasDevice
  const off = busy || !ready
  const undo = card.undo !== null
  const own = (card.details as { text?: unknown } | null)?.text
  const canRewrite = typeof own === 'string' && own.length > 0 && own.length <= MOST_TEXT
  const refuse = (words?: string) => void act(() => api('no', { id: card.id, hash: card.hash, ...(words ? { words } : {}) }))
  return (
    <>
      <h2 className="font-semibold">{undo && card.undo !== '' ? <Plain text={card.undo!} /> : card.what}</h2>
      {undo && <p className="pt-0.5 text-sm text-[color:var(--soft)]">This happens when you say yes: {card.what}</p>}
      <Warnings card={card} />
      <div className="mt-2.5" aria-label="What will be done"><Details value={card.details} /></div>
      {(card.facts?.files.length ?? 0) > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{card.facts!.files.map((f) => <FileCard key={f.id} file={f} onOpen={onFile} />)}</div>}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {no === null ? (
        <>
          {blocked && <p className="mt-3 text-sm text-[color:var(--soft)]">This needs your fingerprint, face or PIN. Add this device first; it takes a moment.</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {blocked
              ? <button type="button" className={cn(css.pill, css.solid)} onClick={onAddDevice} disabled={off}>Add this device</button>
              : <button type="button" className={cn(css.pill, card.risk === 'X' ? css.danger : css.solid)} onClick={() => void act(() => sayYes(card))} disabled={off}>{busy ? 'Checking' : card.putsBack ? 'Put it back' : undo ? 'Take it back' : VERB[card.risk] ?? 'Do it'}</button>}
            <button type="button" className={css.pill} onClick={() => refuse()} disabled={off}>{undo ? 'Leave it' : <>Don&apos;t</>}</button>
            {!undo && <button type="button" className={css.pill} onClick={() => setNo({ words: '', text: false })} disabled={off}>No, because…</button>}
            {!undo && <button type="button" className={cn(css.text, 'ml-1 text-sm')} onClick={() => void act(() => api('no', { id: card.id, hash: card.hash, did: true }))} disabled={off}>I did it myself</button>}
          </div>
        </>
      ) : (
        <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (no.words.trim()) refuse(no.text ? `${NEW_TEXT}${no.words}` : no.words.trim()) }}>
          <label className={css.label}>{no.text ? 'Your text. You get a new card with it.' : 'No, because…'}
            <textarea key={String(no.text)} autoFocus rows={no.text ? 7 : 2} maxLength={MOST_TEXT} className={css.field} value={no.words} placeholder="the fee is 10 lakh, not 12" onChange={(e) => setNo({ ...no, words: e.target.value })} />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="submit" className={cn(css.pill, css.solid)} disabled={off || no.words.trim() === ''}>Tell them</button>
            <button type="button" className={css.pill} onClick={() => setNo(null)} disabled={off}>Back</button>
            {canRewrite && !no.text && <button type="button" className={cn(css.text, 'ml-1 text-sm')} onClick={() => setNo({ words: own, text: true })}>Change the text myself</button>}
          </div>
        </form>
      )}
    </>
  )
}
