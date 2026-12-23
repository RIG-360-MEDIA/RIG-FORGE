'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import { visible } from '@/lib/coworkers/visible'

import { api, sayYes, type Waiting } from './api'
import css from './coworkers.module.css'

const VERB: Record<string, string> = { S: 'Send it', X: 'Delete it', C: 'Do it', D: 'Save it', R: 'Open it' }

/** Hidden and direction-changing characters show as marks, and each value stands alone, so nothing reads as something else. */
function Plain({ text }: { text: string }) {
  return <bdi>{visible(text).map((p, i) => (p.mark ? <mark key={i} className="rounded bg-status-warning/30 px-1 text-xs text-[color:var(--ink)]">{p.text}</mark> : <span key={i}>{p.text}</span>))}</bdi>
}

/** A thing with only an id and a name reads as its name. */
const named = (v: unknown): { id: string; name: string } | null => {
  if (!v || typeof v !== 'object' || Object.keys(v).length !== 2) return null
  const { id, name } = v as Record<string, unknown>
  return typeof id === 'string' && typeof name === 'string' ? { id, name } : null
}

/** Shows everything a yes covers, in full, never cut and never inside a scrolling box: the buttons come after all of it. */
function Details({ value, inside = false }: { value: unknown; inside?: boolean }) {
  if (Array.isArray(value) && value.length > 0) {
    return <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm marker:text-[color:var(--faint)]">{value.map((v, i) => <li key={i}><Details value={v} inside /></li>)}</ol>
  }
  const ref = named(value)
  if (ref) return <span className="break-words text-sm"><Plain text={ref.name} /> <span className="text-xs text-[color:var(--faint)]">(id <Plain text={ref.id} />)</span></span>
  if (value === null || (Array.isArray(value) && value.length === 0)) return <span className="text-sm text-[color:var(--faint)]">(none)</span>
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <dl className={inside ? 'flex flex-col gap-1.5 pt-1' : 'flex flex-col gap-1.5'}>
        {Object.entries(value).map(([k, v]) => {
          const group = v !== null && typeof v === 'object' && !Array.isArray(v) && !named(v)
          return (
            <div key={k} className={group ? 'pt-1' : 'grid gap-x-4 sm:grid-cols-[7.5rem_1fr]'}>
              <dt className="min-w-0 break-words text-[13px] text-[color:var(--faint)] sm:pt-px"><Plain text={k} /></dt>
              <dd className="min-w-0"><Details value={v} inside /></dd>
            </div>
          )
        })}
      </dl>
    )
  }
  if (value === '') return <span className="text-sm text-[color:var(--faint)]">(empty)</span>
  return <span className="whitespace-pre-wrap break-words text-sm"><Plain text={typeof value === 'string' ? value : JSON.stringify(value)} /></span>
}

interface YesCardProps { card: Waiting; hasDevice: boolean; onDone: () => void; onAddDevice: () => void; showGoal?: boolean }

export default function YesCard({ card, hasDevice, onDone, onAddDevice, showGoal = false }: YesCardProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.')
    } finally {
      setBusy(false)
      onDone()
    }
  }
  const blocked = card.needsDevice && !hasDevice
  return (
    <section aria-label="Needs your OK" className={cn(css.card, css.come)}>
      <p className="flex flex-wrap justify-between gap-x-4 text-[13px] text-[color:var(--soft)]">
        <span>Needs your OK · {card.coworker}</span>
        {card.expiresAt && <span className="text-[color:var(--faint)]">Ends {new Date(card.expiresAt).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>}
      </p>
      <h2 className="mt-0.5 font-semibold">{card.what}</h2>
      {showGoal && <p className="mt-1 text-[13px] text-[color:var(--soft)]">The job: <Plain text={card.goal} /></p>}
      {card.task && card.task !== card.goal && <p className="mt-1 text-[13px] text-[color:var(--soft)]">What {card.coworker} was told: <Plain text={card.task} /></p>}
      {card.repeat && <p role="alert" className="mt-3 text-sm font-semibold">This was already asked for, or may already have been done, in this job. Doing it again may do it twice.</p>}
      {card.samePerson && <p role="note" className="mt-3 text-sm font-semibold">Something was already prepared or sent to the same person in this job. Check that this is not the same message again.</p>}
      <div className="mt-2.5" aria-label="What will be done"><Details value={card.details} /></div>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {blocked && <p className="mt-3 text-sm text-[color:var(--soft)]">This needs your fingerprint, face or PIN. Add this device first; it takes a moment.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {blocked
          ? <button type="button" className={cn(css.pill, css.solid)} onClick={onAddDevice} disabled={busy}>Add this device</button>
          : <button type="button" className={cn(css.pill, card.risk === 'X' ? css.danger : css.solid)} onClick={() => void act(() => sayYes(card))} disabled={busy}>{busy ? 'Checking' : VERB[card.risk] ?? 'Do it'}</button>}
        <button type="button" className={css.pill} onClick={() => void act(() => api('no', { id: card.id }))} disabled={busy}>Don&apos;t</button>
      </div>
    </section>
  )
}
