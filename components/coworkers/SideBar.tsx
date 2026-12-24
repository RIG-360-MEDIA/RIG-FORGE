'use client'

import { BookOpen, Hand, Layers, ListChecks, Plus, Repeat2, Search, Settings2, X } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import type { Choices, Line } from './api'
import Computers from './Computers'
import css from './coworkers.module.css'
import Face from './Face'

export const STATE: Record<string, string> = { queued: 'Starting', planning: 'Planning', working: 'Working', waiting: 'Waiting', paused: 'Paused', done: 'Finished', stopped: 'Stopped', failed: 'Could not finish', unsure: 'Please check' }
export const isOpen = (status: string): boolean => ['queued', 'planning', 'working', 'waiting', 'paused'].includes(status)

interface SideBarProps { view: View | null; onView: (v: View) => void; choices: Choices | null; jobs: Line[]; /** How many cards wait for this person. */ needs: number; /** Boards that are not over. */ boards: number; chosen: string | null; mate: string; here: string | null; shown: boolean; onClose: () => void; onMate: (id: string) => void; onJob: (id: string) => void; onNew: () => void }

export type View = 'needs' | 'skills' | 'repeats' | 'knows' | 'settings' | 'mate' | 'boards'

export default function SideBar({ view, onView, choices, jobs, needs, boards, chosen, mate, here, shown, onClose, onMate, onJob, onNew }: SideBarProps) {
  const [find, setFind] = useState<string | null>(null)
  const words = (find ?? '').trim().toLowerCase()
  const list = jobs.filter((j) => `${j.title}\n${j.goal}`.toLowerCase().includes(words))
  return (
    <aside aria-label="Coworkers and jobs" className={cn(css.side, shown && css.sideOpen)}>
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <h1 className="text-lg font-semibold tracking-tight">Coworkers</h1>
        <span className="flex gap-2">
          <button type="button" className={css.round} aria-label="Find a job" aria-expanded={find !== null} onClick={() => setFind(find === null ? '' : null)}><Search size={17} aria-hidden="true" /></button>
          <button type="button" className={css.round} aria-label="New job" onClick={onNew}><Plus size={19} aria-hidden="true" /></button>
          <span className="lg:hidden"><button type="button" className={css.round} aria-label="Close this list" onClick={onClose}><X size={18} aria-hidden="true" /></button></span>
        </span>
      </div>
      {find !== null && <input autoFocus aria-label="Find a job by its words" placeholder="Find a job" value={find} onChange={(e) => setFind(e.target.value)} className="mx-4 mb-2 h-10 rounded-full border border-[color:var(--line)] bg-[color:var(--field)] px-4 text-sm" />}
      <div className={cn('grid gap-1 px-3 pb-3', choices && choices.coworkers.length > 4 ? 'grid-cols-3' : 'grid-cols-4')} role="group" aria-label="Your team">
        {choices?.coworkers.map((c) => (
          <button key={c.id} type="button" title={c.does} aria-pressed={!chosen && !view && c.id === mate} data-here={c.id === here} className={css.mate} onClick={() => onMate(c.id)}>
            <Face id={c.id} size={choices.coworkers.length > 4 ? 56 : 48} busy={jobs.some((j) => j.coworkerId === c.id && ['working', 'planning'].includes(j.status))} />{c.name}
          </button>
        ))}
        <button type="button" aria-current={view === 'mate'} className={css.mate} onClick={() => onView('mate')}>
          <span className={css.newMate} style={{ width: choices && choices.coworkers.length > 4 ? 56 : 48 }}><Plus size={20} aria-hidden="true" /></span>Make one
        </button>
      </div>
      <nav aria-label="Jobs" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {needs > 0 && <button type="button" className={cn(css.row, 'mb-1')} aria-current={view === 'needs'} onClick={() => onView('needs')}><span className={css.needs}><Hand size={18} aria-hidden="true" /></span><span className="flex-1 text-sm font-semibold">Needs you</span><span className={css.count}>{needs}</span></button>}
        {boards > 0 && <button type="button" className={cn(css.row, 'mb-1')} aria-current={view === 'boards'} onClick={() => onView('boards')}><span className={css.boards}><Layers size={18} aria-hidden="true" /></span><span className="flex-1 text-sm font-semibold">Big work</span></button>}
        <ul className="flex flex-col gap-0.5">
          {list.map((j) => (
            <li key={j.id}>
              <button type="button" className={css.row} aria-current={j.id === chosen} onClick={() => onJob(j.id)}>
                <Face id={j.coworkerId} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{j.title}</span>
                  <span className={cn('block truncate text-[13px]', j.stand === 'you' ? 'font-medium' : 'text-[color:var(--soft)]')}>{j.line}</span>
                </span>
                {j.stand === 'you' && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-status-warning" />}
              </button>
            </li>
          ))}
        </ul>
        {jobs.length > 0 && list.length === 0 && <p className="px-2.5 py-2 text-sm text-[color:var(--soft)]">No job has those words.</p>}
      </nav>
      <div className="border-t border-[color:var(--line)] px-3 py-2">
        <button type="button" className={css.row} aria-current={view === 'skills'} onClick={() => onView('skills')}><ListChecks size={18} aria-hidden="true" /><span className="flex-1 text-sm">Skills</span></button>
        <button type="button" className={css.row} aria-current={view === 'repeats'} onClick={() => onView('repeats')}><Repeat2 size={18} aria-hidden="true" /><span className="flex-1 text-sm">Repeating jobs</span></button>
        <button type="button" className={css.row} aria-current={view === 'knows'} onClick={() => onView('knows')}><BookOpen size={18} aria-hidden="true" /><span className="flex-1 text-sm">What they know</span></button>
        <button type="button" className={css.row} aria-current={view === 'settings'} onClick={() => onView('settings')}><Settings2 size={18} aria-hidden="true" /><span className="flex-1 text-sm">Settings</span></button>
      </div>
      <Computers />
    </aside>
  )
}
