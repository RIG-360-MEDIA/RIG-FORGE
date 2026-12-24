'use client'

import { useState } from 'react'

import { api, type Job } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'

/** What the person said must or must not be, always in sight. A tap shows it whole, with the way to take it back. */
export default function Limits({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const { busy, error, act } = useAct(onChanged)
  const shown = job.limits.find((l) => l.id === open)
  if (job.limits.length === 0) return null
  return (
    <div className="pb-2">
      {shown && (
        <div role="group" aria-label="One limit" className={css.limit}>
          <p className="min-w-0 flex-1 break-words text-sm">You said: “<Plain text={shown.quote} />”</p>
          <button type="button" className={css.pill} disabled={busy} onClick={() => void act(async () => { await api(`jobs/${encodeURIComponent(job.id)}/limit`, { limit: shown.id }); setOpen(null) })}>No longer needed</button>
        </div>
      )}
      {error && <p role="alert" className="pb-2 text-sm text-[color:var(--bad)]">{error}</p>}
      <ul aria-label="Your limits" className={css.chips}>
        {job.limits.map((l) => <li key={l.id} className="min-w-0"><button type="button" className={css.chip} aria-expanded={open === l.id} title={l.quote} onClick={() => setOpen(open === l.id ? null : l.id)}><span className="truncate">{l.quote}</span></button></li>)}
      </ul>
    </div>
  )
}
