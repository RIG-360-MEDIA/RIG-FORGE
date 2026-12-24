'use client'

import { useEffect, useState } from 'react'

import type { RunLine, Runs } from '@/lib/coworkers/schedule-runs'

import { api, type Sent } from './api'
import { howLong, SOFT, Trouble, when } from './bits'
import css from './coworkers.module.css'

const HOW: Record<NonNullable<RunLine['outcome']>, string> = { worked: 'Done', partly: 'Partly done', 'nothing-new': 'Nothing new', stuck: 'Got stuck', failed: 'Broke', stopped: 'Stopped by you', 'tried-again': 'Broke at the start, tried again' }
const costOf = (r: Pick<RunLine, 'rupees' | 'noPrice'>): string | null => (r.rupees === 0 && r.noPrice === 0 ? null : `${r.noPrice > 0 ? 'at least ' : ''}₹${r.rupees < 1 && r.rupees > 0 ? r.rupees.toFixed(2) : Math.round(r.rupees).toLocaleString('en-IN')}`)
export const runLine = (r: Pick<RunLine, 'outcome' | 'waits' | 'workedMs' | 'rupees' | 'noPrice'>): string => [r.outcome ? HOW[r.outcome] : r.waits ? 'Waits for you' : 'Still open', r.workedMs >= 1000 ? `worked ${howLong(r.workedMs)}` : null, costOf(r)].filter(Boolean).join(' · ')

/** What each run came to, newest first. */
export default function RepeatRuns({ id, onJob }: { id: string; onJob: (id: string) => void }) {
  const [runs, setRuns] = useState<Array<Sent<RunLine>>>([])
  const [older, setOlder] = useState<string | null>('')
  const [error, setError] = useState<string | null>(null)
  const more = (before: string) => api<Sent<Runs>>(`schedules/runs?id=${encodeURIComponent(id)}${before ? `&before=${encodeURIComponent(before)}` : ''}`).then((r) => { setRuns((all) => (before ? [...all, ...r.runs] : r.runs)); setOlder(r.older) }, (e: unknown) => { setError(e instanceof Error ? e.message : 'Something went wrong.'); setOlder(null) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void more('') }, [id])
  return (
    <div className="mt-2 text-sm">
      <ol aria-label="All runs">{runs.map((r) => <li key={r.id} className="flex flex-wrap gap-x-3 py-1"><button type="button" className={css.text} onClick={() => onJob(r.id)}>{when(r.due ?? r.at)}</button><span className="text-[color:var(--soft)]">{runLine(r)}</span></li>)}</ol>
      {older === null && runs.length === 0 && !error && <p className={SOFT}>It has not run yet.</p>}
      {older && <button type="button" className={css.text} onClick={() => void more(older)}>Show older ones</button>}
      <Trouble words={error} />
    </div>
  )
}
