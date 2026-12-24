'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import type { Choices, Repeat } from './api'
import Awaited from './Awaited'
import { Trouble, useLoad } from './bits'
import Callers from './Callers'
import css from './coworkers.module.css'
import MailStarts from './MailStarts'
import Reminders from './Reminders'
import type { Draft } from './repeatDraft'
import RepeatJobs from './RepeatJobs'
import Watching, { watchesOf } from './Watching'

const TABS = [['jobs', 'Jobs'], ['watching', 'Watching'], ['reminders', 'Reminders'], ['answers', 'Answers'], ['emails', 'Emails'], ['programs', 'Other programs']] as const
type Tab = (typeof TABS)[number][0]
interface RepeatsProps { choices: Choices; tab?: string; first?: string; news?: boolean; start?: Partial<Draft> | null; onJob: (id: string) => void; /** Words for the box of a new job. */ onWrite: (text: string) => void }

/** Everything that begins by itself or waits for a day: one place, one part at a time. */
export default function Repeats({ choices, tab: opened, first, news, start, onJob, onWrite }: RepeatsProps) {
  const list = useLoad<{ schedules: Repeat[] }>('schedules')
  const [picked, setPicked] = useState<Tab | null>(TABS.find(([id]) => id === opened)?.[0] ?? null)
  // A link to one thing does not say whether it is a job or something that is watched.
  const tab: Tab = picked ?? (first && watchesOf(list.data?.schedules ?? []).some((s) => s.id === first) ? 'watching' : 'jobs')
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Repeating jobs</h2>
      <p className="mt-2 text-sm text-[color:var(--soft)]">They start by themselves, even when your PC is off. They still ask before anything is sent. Times are Indian time.</p>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="What starts them">
        {TABS.map(([id, name]) => <button key={id} type="button" aria-pressed={tab === id} className={cn(css.pill, tab === id && css.solid)} onClick={() => setPicked(id)}>{name}</button>)}
      </div>
      {(tab === 'jobs' || tab === 'watching') && <Trouble words={list.error} />}
      {tab === 'jobs' && <RepeatJobs choices={choices} list={list} first={first} start={start} onJob={onJob} />}
      {tab === 'watching' && <Watching list={list} first={first} news={news} onJob={onJob} />}
      {tab === 'reminders' && <Reminders onJob={onJob} />}
      {tab === 'answers' && <Awaited first={first} onWrite={onWrite} />}
      {tab === 'emails' && <MailStarts choices={choices} onJob={onJob} />}
      {tab === 'programs' && <Callers choices={choices} first={first} onJob={onJob} />}
    </div>
  )
}
