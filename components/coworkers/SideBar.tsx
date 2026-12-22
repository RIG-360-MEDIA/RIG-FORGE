'use client'

import { Plus, Search } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import type { Choices, Line } from './api'
import Computers from './Computers'
import css from './coworkers.module.css'
import Face from './Face'

export const STATE: Record<string, string> = { queued: 'Starting', planning: 'Planning', working: 'Working', waiting: 'Waiting', paused: 'Paused', done: 'Finished', stopped: 'Stopped', failed: 'Could not finish', unsure: 'Please check' }
export const isOpen = (status: string): boolean => ['queued', 'planning', 'working', 'waiting', 'paused'].includes(status)

interface SideBarProps { choices: Choices | null; jobs: Line[]; chosen: string | null; mate: string; shown: boolean; onMate: (id: string) => void; onJob: (id: string) => void; onNew: () => void }

export default function SideBar({ choices, jobs, chosen, mate, shown, onMate, onJob, onNew }: SideBarProps) {
  const [find, setFind] = useState<string | null>(null)
  const words = (find ?? '').trim().toLowerCase()
  const list = jobs.filter((j) => j.goal.toLowerCase().includes(words))
  return (
    <aside aria-label="Coworkers and jobs" className={cn(css.side, shown && css.sideOpen)}>
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <h1 className="text-lg font-semibold tracking-tight">Coworkers</h1>
        <span className="flex gap-2">
          <button type="button" className={css.round} aria-label="Find a job" aria-expanded={find !== null} onClick={() => setFind(find === null ? '' : null)}><Search size={17} aria-hidden="true" /></button>
          <button type="button" className={css.round} aria-label="New job" onClick={onNew}><Plus size={19} aria-hidden="true" /></button>
        </span>
      </div>
      {find !== null && <input autoFocus aria-label="Find a job by its words" placeholder="Find a job" value={find} onChange={(e) => setFind(e.target.value)} className="mx-4 mb-2 h-10 rounded-full border border-[color:var(--line)] bg-[color:var(--field)] px-4 text-sm" />}
      <div className="grid grid-cols-3 gap-1 px-3 pb-2" role="group" aria-label="Your team">
        {choices?.coworkers.map((c) => (
          <button key={c.id} type="button" title={c.does} aria-pressed={!chosen && c.id === mate} className={css.mate} onClick={() => onMate(c.id)}>
            <Face id={c.id} size={56} busy={jobs.some((j) => j.coworkerId === c.id && ['working', 'planning'].includes(j.status))} />{c.name}
          </button>
        ))}
      </div>
      <nav aria-label="Jobs" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <ul className="flex flex-col gap-0.5">
          {list.map((j) => (
            <li key={j.id}>
              <button type="button" className={css.row} aria-current={j.id === chosen} onClick={() => onJob(j.id)}>
                <Face id={j.coworkerId} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{j.goal}</span>
                  <span className={cn('block truncate text-[13px]', j.needsYes > 0 ? 'font-semibold' : 'text-[color:var(--soft)]')}>{j.needsYes > 0 ? 'Needs your OK' : STATE[j.status] ?? j.status}</span>
                </span>
                {j.needsYes > 0 && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-status-warning" />}
              </button>
            </li>
          ))}
        </ul>
        {jobs.length > 0 && list.length === 0 && <p className="px-2.5 py-2 text-sm text-[color:var(--soft)]">No job has those words.</p>}
      </nav>
      <Computers />
    </aside>
  )
}
