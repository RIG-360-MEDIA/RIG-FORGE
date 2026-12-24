'use client'

import { cn } from '@/components/ui/cn'

import { api, type Job } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'
import { notTyped } from './typed'

const GO_ON = 'Keep going from where you stopped.'
/** It only ran out of steps: these words give it a new stretch. */
const CARRY_ON = 'Go on.'

/** A job that stopped before its end: why, and what the person can do. One card, not a silent "Stopped". */
export default function Ended({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const { busy, error, act } = useAct(onChanged)
  if (!job.ended) return null
  const at = `jobs/${encodeURIComponent(job.id)}`
  return (
    <section aria-label="It stopped" className={cn(css.card, css.come)}>
      <h2 className="font-semibold">{job.ended.byPerson ? 'You stopped this' : job.canCarryOn ? 'This needs more time' : job.stand === 'failed' ? 'This could not be finished' : 'This stopped before the end'}</h2>
      {!job.ended.byPerson && <p className="mt-0.5 break-words text-sm text-[color:var(--soft)]"><Plain text={job.ended.why} /></p>}
      <p className="mt-0.5 text-sm text-[color:var(--soft)]">What is done so far stays.</p>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {job.status === 'failed' && !job.canCarryOn && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void act(() => api(`${at}/again`, { what: 'try' }))}>Try again</button>}
        {(job.status !== 'failed' || job.canCarryOn) && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void act(() => api(`${at}/say`, { text: job.canCarryOn ? CARRY_ON : GO_ON, files: [], askThem: true, ...notTyped(job.canCarryOn ? CARRY_ON : GO_ON) }))}>{job.canCarryOn ? 'Carry on' : 'Keep going'}</button>}
        <button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => api(`${at}/put-away`, {}))}>Stop here</button>
      </div>
    </section>
  )
}
