'use client'

import { Clock3 } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { Job } from './api'
import { howLong, when } from './bits'
import css from './coworkers.module.css'
import { colourOf } from './Face'

const SHOW_TIME_AFTER = 15_000
const SLOW_START = 60_000

/** One line: what happens now, or why nothing moves. Long waits show how long, so nobody wonders. */
export default function Now({ job }: { job: Job }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const { still, plan } = job
  if (!still || (still.kind === 'you' && job.waiting.length > 0)) return null
  const moves = still.kind === 'doing' || still.kind === 'thinking' || still.kind === 'line'
  const since = still.since ? now - new Date(still.since).getTime() : 0
  const text = still.text === 'Starting' && since > SLOW_START ? 'This takes longer than usual to start' : still.text
  const at = plan ? plan.steps.findIndex((s) => s.state === 'doing' || s.state === 'open') : -1
  return (
    <p aria-live="polite" className="mt-3 flex items-center gap-2 pl-[15px] text-sm text-[color:var(--soft)]">
      {moves ? <span className={css.dots} style={{ color: colourOf(still.coworkerId) }} aria-hidden="true"><span /><span /><span /></span> : <Clock3 size={15} aria-hidden="true" className="shrink-0" />}
      <span className="min-w-0 break-words">
        {text}{still.at && (still.kind === 'away' ? ` at ${when(still.at)}` : ` ${when(still.at)}`)}
        <span aria-hidden="true" className="text-[color:var(--faint)]">{moves && since > SHOW_TIME_AFTER && ` · ${howLong(since)}`}{plan && at >= 0 && ` · Step ${at + 1} of ${plan.steps.length}`}</span>
      </span>
    </p>
  )
}
