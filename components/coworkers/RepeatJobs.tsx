'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Choices, type Repeat } from './api'
import { SOFT, Small, useShowOnce, type Loaded } from './bits'
import css from './coworkers.module.css'
import Face from './Face'
import { lastRun } from './lastRun'
import { changed, dayFromNow, draftOf, EMPTY, extrasOf, ruleOf, type Draft } from './repeatDraft'
import RepeatForm, { at } from './RepeatForm'
import RepeatNotes from './RepeatNotes'
import { MODES, whyRepeat } from './repeatWords'

interface JobsProps { choices: Choices; list: Loaded<{ schedules: Repeat[] }>; first?: string; /** A form already filled in, from a finished job. */ start?: Partial<Draft> | null; onJob: (id: string) => void }

/** Jobs that start by themselves: what, who, when; pause, change, run now, and what happened last time. */
export default function RepeatJobs({ choices, list, first, start, onJob }: JobsProps) {
  const { data, busy, act } = list
  const none = choices.models.length === 0
  const empty = (): Draft => ({ ...EMPTY, coworkerId: choices.coworkers[0]?.id ?? '' })
  const [draft, setDraft] = useState<Draft | null>(start ? { ...empty(), ...start } : null)
  const [notes, setNotes] = useState<string | null>(null)
  /** The one just saved: it may run once to be tried. */
  const [saved, setSaved] = useState<string | null>(null)
  const jobs = data?.schedules.filter((s) => s.kind === 'job' || s.kind === 'deadlines') ?? []
  useShowOnce(first, data !== null)
  const run = (id: string, asFirst: boolean) => void act(async () => { const r = await api<{ id: string }>('schedules/run', { id, first: asFirst }); setSaved(null); onJob(r.id) })
  const change = (id: string, what: Record<string, unknown>) => void act(() => api('schedules/change', { id, change: what }))
  const save = async (d: Draft) => {
    const old = d.id === null ? null : jobs.find((s) => s.id === d.id)
    if (old) {
      const what = changed(d, draftOf(old))
      if (Object.keys(what).length === 0 || (await act(() => api('schedules/change', { id: d.id, change: what })))) setDraft(null)
      return
    }
    if (await act(async () => setSaved((await api<{ id: string }>('schedules', { kind: 'job', goal: d.goal, coworkerId: d.coworkerId, modelId: d.modelId || null, projectId: d.projectId || null, rule: ruleOf(d), needsComputer: d.needsComputer, extras: extrasOf(d) })).id))) setDraft(null)
  }
  const form = (d: Draft) => <RepeatForm draft={d} choices={choices} busy={busy} onChange={setDraft} onSave={() => void save(d)} onCancel={() => setDraft(null)} />
  const row = (s: Repeat) => {
    if (draft?.id === s.id) return <li key={s.id} className="border-b border-[color:var(--line)] pb-4">{form(draft)}</li>
    const last = lastRun(s.lastJob)
    const why = whyRepeat(s.reason, s.status)
    const x = s.extras
    const trying = s.status !== 'ended' && x.tryUntil ? x.tryUntil : null
    const facts = [x.mode && MODES.find(([id]) => id === x.mode)?.[1], x.doneWhen && `Finished when: ${x.doneWhen}`, x.quiet && `Quiet from ${x.quiet.from} to ${x.quiet.to}`, x.times && s.status !== 'ended' && `${x.times} more ${x.times === 1 ? 'time' : 'times'}`, x.endsOn && s.status !== 'ended' && `Last day ${day(x.endsOn)}`].filter(Boolean)
    return (
      <li key={s.id} id={`at-${s.id}`} className="flex items-start gap-3 border-b border-[color:var(--line)] py-4">
        <Face id={s.coworkerId} size={40} />
        <div className="min-w-0 flex-1">
          <h3 className="whitespace-pre-wrap break-words font-semibold">{s.goal.length > 220 ? `${s.goal.slice(0, 220)}…` : s.goal}</h3>
          <p className="text-sm text-[color:var(--soft)]">{s.when}{s.nextAt && ` · next ${at(s.nextAt)}`}{s.status === 'ended' && ' · finished'}</p>
          {facts.length > 0 && <p className={SOFT}>{facts.join(' · ')}</p>}
          {last && <p className={cn('text-[13px]', last.needs ? 'font-medium' : 'text-[color:var(--soft)]')}>{last.text}</p>}
          {why && <p className={SOFT}>{why}</p>}
          {trying && (
            <div className={css.warn}><span>For now it only writes what it would do, until {day(trying)}. Nothing is sent or changed.</span>
              <span className="flex flex-wrap gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => change(s.id, { tryUntil: null })}>Let it work now</button><button type="button" className={css.pill} disabled={busy} onClick={() => change(s.id, { tryUntil: dayFromNow(14, Date.parse(`${trying}T06:00:00Z`)) })}>Two weeks more</button></span>
            </div>
          )}
          <span className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
            {s.lastJob && <Small onClick={() => onJob(s.lastJob!.id)}>See the last one</Small>}
            {s.status !== 'ended' && s.kind === 'job' && <Small off={busy} onClick={() => run(s.id, false)}>Run now</Small>}
            {s.status !== 'ended' && s.rule !== null && <Small off={busy} onClick={() => setDraft(draftOf(s))}>Change</Small>}
            {s.kind === 'job' && <Small onClick={() => setNotes(notes === s.id ? null : s.id)}>Its notes</Small>}
            {s.status !== 'ended' && x.doneWhen && <Small off={busy} sure="Is the goal reached? Then it ends for good." onClick={() => void act(() => api('schedules/end', { id: s.id }))}>The goal is reached</Small>}
            <Small off={busy} sure="Remove this repeating job?" onClick={() => void act(() => api('schedules/remove', { id: s.id }))}>Remove</Small>
          </span>
          {notes === s.id && <RepeatNotes id={s.id} />}
        </div>
        {s.status !== 'ended' && <input type="checkbox" role="switch" aria-label={`Run: ${s.goal}`} className={css.switch} checked={s.status === 'on'} disabled={busy} onChange={(e) => void act(() => api('schedules/turn', { id: s.id, on: e.target.checked }))} />}
      </li>
    )
  }
  return (
    <>
      {!draft && <button type="button" className={cn(css.pill, css.solid, 'mt-5')} disabled={none} onClick={() => { setSaved(null); setDraft(empty()) }}>New repeating job</button>}
      {saved && !draft && <p role="status" className={cn(css.warn, 'items-start')}>Saved. You can let it run once now, to see how it does.<span className="flex gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => run(saved, true)}>Run it once now</button><button type="button" className={css.pill} onClick={() => setSaved(null)}>Not now</button></span></p>}
      {draft && draft.id === null && form(draft)}
      {data && !jobs.some((s) => s.kind === 'deadlines') && !draft && !none && (
        <div className="mt-6 flex items-center gap-3 border-b border-[color:var(--line)] pb-4">
          <Face id="w06" size={40} />
          <span className="min-w-0 flex-1"><strong className="block font-semibold">Drafts before deadlines</strong><span className="text-sm text-[color:var(--soft)]">Every weekday at 9 am, Projects looks for tasks due in 3 days, tomorrow, today or just late, and writes the reminders for you to check.</span></span>
          <button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => api('schedules', { kind: 'deadlines', goal: '', coworkerId: 'w06', modelId: null, projectId: null, rule: { every: 'week', days: [1, 2, 3, 4, 5], time: '09:00' }, needsComputer: false }))}>Turn on</button>
        </div>
      )}
      <ul className="mt-2 flex flex-col">{jobs.map(row)}</ul>
    </>
  )
}
const day = (d: string): string => new Date(`${d}T06:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
