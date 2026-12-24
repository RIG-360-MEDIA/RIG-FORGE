import { Check, ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { CardView, WorkerLine } from '@/lib/coworkers/board-view'
import { whyNot } from '@/lib/coworkers/why-not'

import type { Choices, Sent } from './api'
import { Plain, when } from './bits'
import css from './coworkers.module.css'
import Face from './Face'
import { cardWhy } from './parts'

export type Card = Sent<CardView>
const STATE: Record<Card['state'], string> = { todo: 'To do', working: 'Working', check: 'Look at it', done: 'Done', stuck: 'Stuck', dropped: 'Left out' }
const TICK: Partial<Record<Card['state'], string>> = { done: 'done', working: 'doing' }
export interface CardInput { title: string; task: string; needs: number[]; coworker: string | null; notBefore: string | null }

/** `card` empty: a new one. */
export function CardForm({ card, all, coworkers, busy, onSave, onCancel }: { card?: Card; all: readonly Card[]; coworkers: Choices['coworkers']; busy: boolean; onSave: (c: CardInput) => Promise<void>; onCancel: () => void }) {
  const [c, setC] = useState<CardInput>({ title: card?.title ?? '', task: card?.task ?? '', needs: card?.needs ?? [], coworker: card?.coworkerId ?? null, notBefore: card?.notBefore ?? null })
  const others = all.filter((x) => x.no !== card?.no)
  return (
    <form aria-label={card ? 'Change this card' : 'New card'} className={cn(css.card, css.wide, 'mt-3 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void onSave(c) }}>
      <label className={css.label}>Name<input autoFocus required maxLength={120} className={css.field} value={c.title} onChange={(e) => setC({ ...c, title: e.target.value })} /></label>
      <label className={css.label}>What has to be done, in full<textarea required rows={5} maxLength={4000} className={css.field} value={c.task} onChange={(e) => setC({ ...c, task: e.target.value })} /></label>
      <span className="grid gap-3 sm:grid-cols-2">
        <label className={css.label}>Who<select className={css.field} value={c.coworker ?? ''} onChange={(e) => setC({ ...c, coworker: e.target.value || null })}><option value="">The one of the board</option>{coworkers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label className={css.label}>Not before<input type="date" className={css.field} value={c.notBefore ?? ''} onChange={(e) => setC({ ...c, notBefore: e.target.value || null })} /></label>
      </span>
      {others.length > 0 && <fieldset><legend className="pb-1.5 text-[13px] text-[color:var(--soft)]">It begins after these are done</legend><span className={css.chips}>{others.map((o) => <button key={o.no} type="button" className={css.chip} aria-pressed={c.needs.includes(o.no)} onClick={() => setC({ ...c, needs: c.needs.includes(o.no) ? c.needs.filter((n) => n !== o.no) : [...c.needs, o.no] })}><span className="truncate"><Plain text={o.title} /></span></button>)}</span></fieldset>}
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}

/** Who works on a card now, from the record. */
function Workers({ lines }: { lines: readonly Sent<WorkerLine>[] }) {
  if (lines.length === 0) return null
  return <ul aria-label="Who works on it" className="mt-2 flex flex-col gap-1.5 text-[13px] text-[color:var(--soft)]">{lines.map((w) => <li key={w.jobId} className="flex items-center gap-2" style={{ paddingLeft: Math.min(w.depth, 4) * 18 }}><Face id={w.coworkerId} size={20} /><span className="min-w-0 truncate">{w.coworker}: <Plain text={w.lastStep ?? w.task} />{w.needsYes > 0 && ' · needs you'}</span></li>)}</ul>
}

interface CardProps { card: Card; all: readonly Card[]; place: number; over: boolean; busy: boolean; coworkers: Choices['coworkers']; onGo: (what: string, more?: Record<string, unknown>) => Promise<boolean>; onJob: (id: string) => void }

/** One card. Its result comes first when there is one to look at; the rest opens on a press. */
export default function BoardCard({ card: c, all, place, over, busy, coworkers, onGo, onJob }: CardProps) {
  const [mode, setMode] = useState<'' | 'back' | 'change'>('')
  const [words, setWords] = useState('')
  const waits = c.waitsFor.map((n) => all.find((x) => x.no === n)?.title ?? `card ${n}`)
  const go = (what: string, more: Record<string, unknown> = {}) => void onGo(what, { no: c.no, ...more })
  const open = !over && (c.state === 'todo' || c.state === 'stuck')
  return (
    <li className="border-b border-[color:var(--line)] py-4" id={`card-no-${c.no}`}>
      <div className="flex items-start gap-3">
        <span className={css.tick} data-state={TICK[c.state] ?? 'number'} aria-hidden="true">{c.state === 'done' ? <Check size={13} strokeWidth={3} /> : c.state === 'working' ? null : place}</span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold"><Plain text={c.title} /></h3>
          <p className={cn('text-[13px]', c.state === 'check' || c.state === 'stuck' ? 'font-medium' : 'text-[color:var(--soft)]')}>{[STATE[c.state], c.coworker, waits.length > 0 && `after: ${waits.join(', ')}`, c.state === 'todo' && c.notBefore && `not before ${when(`${c.notBefore}T06:00:00Z`).split(' ').slice(0, -2).join(' ')}`].filter(Boolean).join(' · ')}</p>
          {c.why && <p className="mt-1 break-words text-sm"><Plain text={cardWhy(c.why)} /></p>}
          <Workers lines={c.workers} />
          {c.result && (c.state === 'check'
            ? <p className="mt-2 whitespace-pre-wrap break-words rounded-2xl bg-[color:var(--bubble)] px-4 py-3 text-sm"><Plain text={c.result} /></p>
            : <details><summary className={cn(css.fold, '-ml-[15px]')}>What it brought<ChevronRight size={13} aria-hidden="true" /></summary><p className="whitespace-pre-wrap break-words pt-1 text-sm"><Plain text={c.result} /></p></details>)}
          <details><summary className={cn(css.fold, '-ml-[15px]')}>The task<ChevronRight size={13} aria-hidden="true" /></summary><p className="whitespace-pre-wrap break-words pt-1 text-sm text-[color:var(--soft)]"><Plain text={c.task} /></p></details>
          {mode === 'back' && (
            <form className="mt-2" onSubmit={(e) => { e.preventDefault(); void onGo('back', { no: c.no, words: words.trim() }).then((ok) => { if (ok) { setMode(''); setWords('') } }) }}>
              <label className={css.label}>What should be different?<textarea autoFocus required rows={2} maxLength={2000} className={css.field} value={words} onChange={(e) => setWords(e.target.value)} /></label>
              <span className="mt-2 flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || words.trim() === ''}>Send back</button><button type="button" className={css.pill} onClick={() => setMode('')}>Cancel</button></span>
            </form>
          )}
          {mode === 'change' && <CardForm card={c} all={all} coworkers={coworkers} busy={busy} onSave={async (card) => { if (await onGo('change', { no: c.no, card })) setMode('') }} onCancel={() => setMode('')} />}
          {mode === '' && (
            <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
              {!over && c.state === 'check' && <><button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => go('accept')}>It is good</button><button type="button" className={css.pill} disabled={busy} onClick={() => setMode('back')}>Send back…</button></>}
              {!over && c.state === 'stuck' && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => go('again')}>Try again</button>}
              {c.jobId && <button type="button" className={css.text} aria-label={`Open the talk of ${c.title}`} onClick={() => onJob(c.jobId!)}>Open the talk</button>}
              {open && <button type="button" className={css.text} aria-label={`Change ${c.title}`} onClick={() => setMode('change')}>Change</button>}
              {open && place > 1 && <button type="button" className={css.text} aria-label={`${c.title}: earlier`} disabled={busy} onClick={() => go('move', { place: place - 1 })}>Earlier</button>}
              {open && place < all.length && <button type="button" className={css.text} aria-label={`${c.title}: later`} disabled={busy} onClick={() => go('move', { place: place + 1 })}>Later</button>}
              {!over && c.state !== 'working' && c.state !== 'done' && <button type="button" className={css.text} aria-label={`Leave out ${c.title}`} disabled={busy} onClick={() => { if (window.confirm(`Leave out "${c.title}"?`)) go('drop') }}>Leave out</button>}
            </span>
          )}
        </div>
      </div>
    </li>
  )
}
