'use client'

import { useState } from 'react'

import Button from '@/components/ui/Button'
import { visible } from '@/lib/coworkers/visible'

import { api, sayYes, type Waiting } from './api'

const VERB: Record<string, string> = { S: 'Send it', X: 'Delete it', C: 'Do it', D: 'Save it', R: 'Open it' }

/** Hidden and direction-changing characters show as marks, and each value stands alone, so nothing reads as something else. */
function Plain({ text }: { text: string }) {
  return <bdi>{visible(text).map((p, i) => (p.mark ? <mark key={i} className="rounded bg-status-warning/20 px-1 text-xs text-text-primary">{p.text}</mark> : <span key={i}>{p.text}</span>))}</bdi>
}

/** Shows everything a yes covers, in full, never cut and never inside a scrolling box: the buttons come after all of it. */
function Details({ value, inside = false }: { value: unknown; inside?: boolean }) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <dl className={inside ? 'flex flex-col gap-2' : 'grid gap-x-4 gap-y-3 sm:grid-cols-[7rem_1fr]'}>
        {Object.entries(value).map(([k, v]) => (
          <div key={k} className={inside ? undefined : 'contents'}>
            <dt className="text-xs text-text-muted sm:pt-0.5"><Plain text={k} /></dt>
            <dd className="min-w-0"><Details value={v} inside /></dd>
          </div>
        ))}
      </dl>
    )
  }
  if (value === '') return <span className="text-sm text-text-muted">(empty)</span>
  return <span className="whitespace-pre-wrap break-words text-sm text-text-primary"><Plain text={typeof value === 'string' ? value : JSON.stringify(value)} /></span>
}

interface YesCardProps { card: Waiting; hasDevice: boolean; onDone: () => void; onAddDevice: () => void }

export default function YesCard({ card, hasDevice, onDone, onAddDevice }: YesCardProps) {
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
    <section aria-label="Needs your yes" className="rounded-card border-2 border-status-warning bg-surface-raised p-4 md:p-5">
      <p className="text-sm font-semibold text-text-primary">{card.coworker} needs your yes: {card.what}</p>
      <p className="mt-1 text-xs text-text-secondary">Your job: <Plain text={card.goal} /></p>
      {card.task && card.task !== card.goal && <p className="mt-1 text-xs text-text-secondary">What the coworker was told: <Plain text={card.task} /></p>}
      {card.repeat && <p role="alert" className="mt-3 text-sm font-semibold text-text-primary">This was already asked for, or may already have been done, in this job. Doing it again may do it twice.</p>}
      <div className="mt-4 rounded-card bg-surface-sunken p-3" aria-label="What will be done"><Details value={card.details} /></div>
      {card.expiresAt && <p className="mt-2 text-xs text-text-muted">Ends by itself on {new Date(card.expiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} if you do nothing.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-status-danger">{error}</p>}
      {blocked && <p className="mt-3 text-sm text-text-secondary">This needs your fingerprint, face or PIN. Add this device first; it takes a moment.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {blocked
          ? <Button onClick={onAddDevice} disabled={busy}>Add this device</Button>
          : <Button variant={card.risk === 'X' ? 'critical' : 'default'} onClick={() => void act(() => sayYes(card))} disabled={busy}>{busy ? 'Checking' : VERB[card.risk] ?? 'Do it'}</Button>}
        <Button variant="subtle" onClick={() => void act(() => api('no', { id: card.id }))} disabled={busy}>Don&apos;t</Button>
      </div>
    </section>
  )
}
