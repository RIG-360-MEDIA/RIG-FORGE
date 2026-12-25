'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { HabitAsk } from '@/lib/coworkers/memory-habit'
import type { JobMemory, WhyUsed } from '@/lib/coworkers/memory-used'

import { api, type Job, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useAct } from './bits'
import css from './coworkers.module.css'
import { HabitCard } from './DraftCards'
import { type Forgot, staysOf } from './parts'

const WHY: Record<WhyUsed, string> = { rule: 'Given to every job', firm: 'A rule of the company', words: 'Fits what you asked', phrase: 'You said what it is for', read: 'It came up in what was read', asked: 'The coworker looked it up' }
type Data = Sent<JobMemory> & { habits: Array<Sent<HabitAsk>> }

/** Under a finished answer: which remembered things went into it, and what it wrote down. One closed line, or nothing. */
export default function UsedMemory({ job }: { job: Job }) {
  const [data, setData] = useState<Data | null>(null)
  const load = useCallback(() => { api<Data>(`jobs/${encodeURIComponent(job.id)}/memory`).then(setData, () => {}) }, [job.id])
  useEffect(load, [load, job.status])
  const { busy, error, act } = useAct(load)
  const [stays, setStays] = useState<string | null>(null)
  const forgetAll = () => void act(async () => { setStays(staysOf(await api<Forgot>('notes/lessons', { do: 'forget', jobId: job.id }))) })
  if (!data) return null
  const { given, learned, habits } = data
  const lessons = learned.filter((l) => l.status === 'proposed').length > 1
  return (
    <div className="pl-[15px]">
      {given.length + learned.length > 0 && (
        <details className="mt-1">
          <summary className={cn(css.fold, '-ml-2 text-[13px]')}>{[given.length > 0 && `Used ${given.length === 1 ? 'one thing' : `${given.length} things`} I remember`, learned.length > 0 && `${given.length > 0 ? 'w' : 'W'}rote down ${learned.length === 1 ? 'one' : learned.length}`].filter(Boolean).join(', ')}</summary>
          <ul className="flex max-w-[40rem] flex-col gap-2 pt-1.5 text-sm">
            {given.map((n) => <li key={`g-${n.id}-${n.why}`} className="break-words"><span className="font-medium"><Plain text={n.topic} /></span>: <Plain text={n.text} /><span className={`block ${SOFT}`}>{WHY[n.why]}</span></li>)}
            {learned.map((n) => (
              <li key={`l-${n.id}`} className="break-words">
                <span className={`block ${SOFT}`}>{n.toShare ? `Only you see this. Share it with ${n.scope === 'firm' ? 'the company' : 'the project'}?` : n.status === 'proposed' ? (n.scope === 'me' ? 'Would like to remember' : 'Waits for a yes') : 'Remembers from now on'}</span><span className="font-medium"><Plain text={n.topic} /></span>: <Plain text={n.text} />
                <span className="flex gap-4 text-[13px]">{n.status === 'proposed' && <Small off={busy} label={`${n.toShare ? 'Share' : 'Keep'}: ${n.topic}`} onClick={() => void act(() => api('notes/answer', { id: n.id, yes: true, seen: n.text }))}>{n.toShare ? 'Share it' : 'Keep it'}</Small>}<Small off={busy} label={`Forget: ${n.topic}`} onClick={() => void act(() => api('notes/remove', { id: n.id }))}>Forget it</Small></span>
              </li>
            ))}
          </ul>
          {lessons && <p className="mt-2 text-[13px]"><Small off={busy} sure="Forget everything this job wrote down?" onClick={forgetAll}>Forget all of this</Small></p>}
        </details>
      )}
      {habits.map((h) => <HabitCard key={h.id} habit={h} busy={busy} act={act} />)}
      {stays && <p role="status" className={`mt-1 ${SOFT}`}>{stays}</p>}
      <Trouble words={error} />
    </div>
  )
}
