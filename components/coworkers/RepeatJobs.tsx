'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Choices, type Repeat } from './api'
import { Plain, SOFT, Small, useShowOnce, type Loaded } from './bits'
import CostAsk, { costIn, type Costly } from './CostAsk'
import css from './coworkers.module.css'
import Face from './Face'
import { lastRun } from './lastRun'
import { changed, dayFromNow, draftOf, EMPTY, extrasOf, ruleOf, type Draft } from './repeatDraft'
import RepeatForm, { at } from './RepeatForm'
import RepeatFiles, { NewFiles } from './RepeatFiles'
import RepeatNotes from './RepeatNotes'
import RepeatRuns from './RepeatRuns'
import { whyRepeat } from './repeatWords'

interface JobsProps { choices: Choices; list: Loaded<{ schedules: Repeat[] }>; first?: string; /** A form already filled in, from a finished job. */ start?: Partial<Draft> | null; onJob: (id: string) => void }

/** Where a missing sign-in or PC is put right. Forge itself keeps the Google sign-in. */
const CONNECT = [['google', 'Connect Google', '/dashboard/profile'], ['microsoft', 'Sign in to Microsoft', '/dashboard/coworkers?open=devices'], ['computer', 'Add your PC', '/dashboard/coworkers?open=computers']] as const

/** Jobs that start by themselves: what, who, when; pause, change, run now, and what happened last time. */
export default function RepeatJobs({ choices, list, first, start, onJob }: JobsProps) {
  const { data, busy, act } = list
  const none = choices.models.length === 0
  const empty = (): Draft => ({ ...EMPTY, coworkerId: choices.coworkers[0]?.id ?? '' })
  const [draft, setDraft] = useState<Draft | null>(start ? { ...empty(), ...start } : null)
  /** What is open under one of them. */
  const [under, setUnder] = useState<{ id: string; what: 'notes' | 'runs' | 'files' } | null>(null)
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([])
  /** The one just saved: it may run once to be tried. */
  const [saved, setSaved] = useState<string | null>(null)
  const jobs = data?.schedules.filter((s) => s.kind === 'job' || s.kind === 'deadlines') ?? []
  useShowOnce(first, data !== null)
  const run = (id: string, asFirst: boolean) => void act(async () => { const r = await api<{ id: string }>('schedules/run', { id, first: asFirst }); setSaved(null); onJob(r.id) })
  const change = (id: string, what: Record<string, unknown>) => void act(() => api('schedules/change', { id, change: what }))
  const [asked, setAsked] = useState(0)
  const [costly, setCostly] = useState<Costly | null>(null)
  /** There is no list of models beside this press, so a cost is asked for by itself. */
  const deadlines = (mayCost = false): void => void act(async () => {
    setCostly(null)
    await api('schedules', { kind: 'deadlines', goal: '', coworkerId: 'w06', modelId: null, projectId: null, rule: { every: 'week', days: [1, 2, 3, 4, 5], time: '09:00' }, needsComputer: false, ...(mayCost ? { mayCost } : {}) }).catch((e: unknown) => {
      const words = costIn(e)
      if (!words) throw e
      setCostly({ words, go: () => deadlines(true) })
    })
  })
  const save = async (d: Draft, mayCost: boolean) => {
    const old = d.id === null ? null : jobs.find((s) => s.id === d.id)
    if (old) {
      const what = changed(d, draftOf(old))
      if (Object.keys(what).length === 0 || (await act(() => api('schedules/change', { id: d.id, change: what })))) setDraft(null)
      return
    }
    if (await act(async () => setSaved((await api<{ id: string }>('schedules', { kind: 'job', goal: d.goal, coworkerId: d.coworkerId, modelId: d.modelId || null, projectId: d.projectId || null, rule: ruleOf(d), needsComputer: d.needsComputer, extras: extrasOf(d), ...(files.length > 0 ? { files: files.map((f) => f.id) } : {}), ...(mayCost ? { mayCost } : {}) }).catch((e: unknown) => { if (costIn(e)) setAsked((n) => n + 1); throw e })).id))) { setDraft(null); setFiles([]) }
  }
  const form = (d: Draft) => <RepeatForm draft={d} choices={choices} busy={busy} onChange={setDraft} withFiles={files.length > 0} asked={asked} onSave={(mayCost) => void save(d, mayCost)} onCancel={() => { setDraft(null); setFiles([]) }}>{d.id === null && <NewFiles files={files} onChange={setFiles} />}</RepeatForm>
  const open = (id: string, what: 'notes' | 'runs' | 'files') => setUnder(under?.id === id && under.what === what ? null : { id, what })
  const row = (s: Repeat) => {
    if (draft?.id === s.id) return <li key={s.id} className="border-b border-[color:var(--line)] pb-4">{form(draft)}</li>
    const last = lastRun(s.lastJob)
    const why = whyRepeat(s.reason, s.status)
    const x = s.extras
    const trying = s.status !== 'ended' && x.tryUntil ? x.tryUntil : null
    // The last line is the time of trying, which has a place and buttons of its own.
    const facts = s.status === 'ended' ? [] : x.tryUntil ? s.settings.slice(0, -1) : s.settings
    return (
      <li key={s.id} id={`at-${s.id}`} className="flex items-start gap-3 border-b border-[color:var(--line)] py-4">
        <Face id={s.coworkerId} size={40} />
        <div className="min-w-0 flex-1">
          <h3 className="whitespace-pre-wrap break-words font-semibold">{s.goal.length > 220 ? `${s.goal.slice(0, 220)}…` : s.goal}</h3>
          <p className="text-sm text-[color:var(--soft)]">{s.when}{s.nextAt && ` · next ${at(s.nextAt)}`}{s.status === 'ended' && ' · finished'}</p>
          {facts.length > 0 && <p className={SOFT}>{facts.join(' · ')}</p>}
          {last && <p className={cn('text-[13px]', last.needs ? 'font-medium' : 'text-[color:var(--soft)]')}>{last.text}</p>}
          {why && <p className={SOFT}>{why}</p>}
          {s.files.length > 0 && <p className={SOFT}>With each run: <Plain text={s.files.join(', ')} /></p>}
          {s.missing.length > 0 && <div className={css.warn}><span><strong className="font-semibold">Cannot run yet.</strong> {s.missing.map((m) => m.says).join(' ')}</span>{CONNECT.filter(([to]) => s.missing.some((m) => m.connect === to)).map(([to, name, href]) => <a key={to} className={css.pill} href={href}>{name}</a>)}</div>}
          {trying && (
            <div className={css.warn}><span>For now it only writes what it would do, until {day(trying)}. Nothing is sent or changed.</span>
              <span className="flex flex-wrap gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => change(s.id, { tryUntil: null })}>Let it work now</button><button type="button" className={css.pill} disabled={busy} onClick={() => change(s.id, { tryUntil: dayFromNow(14, Date.parse(`${trying}T06:00:00Z`)) })}>Two weeks more</button></span>
            </div>
          )}
          <span className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
            {s.lastJob && <Small onClick={() => onJob(s.lastJob!.id)}>See the last one</Small>}
            {s.status !== 'ended' && s.kind === 'job' && <Small off={busy} onClick={() => run(s.id, false)}>Run now</Small>}
            {s.status !== 'ended' && s.rule !== null && <Small off={busy} onClick={() => setDraft(draftOf(s))}>Change</Small>}
            {s.kind === 'job' && <><Small onClick={() => open(s.id, 'runs')}>All runs</Small><Small onClick={() => open(s.id, 'files')}>Files</Small><Small onClick={() => open(s.id, 'notes')}>Its notes</Small></>}
            {s.status !== 'ended' && x.doneWhen && <Small off={busy} sure="Is the goal reached? Then it ends for good." onClick={() => void act(() => api('schedules/end', { id: s.id }))}>The goal is reached</Small>}
            <Small off={busy} sure="Remove this repeating job?" onClick={() => void act(() => api('schedules/remove', { id: s.id }))}>Remove</Small>
          </span>
          {under?.id === s.id && (under.what === 'notes' ? <RepeatNotes id={s.id} /> : under.what === 'runs' ? <RepeatRuns id={s.id} onJob={onJob} /> : <RepeatFiles id={s.id} onChanged={() => void list.act(async () => {})} />)}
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
      {costly && <CostAsk costly={costly} onEnd={() => setCostly(null)} />}
      {data && !jobs.some((s) => s.kind === 'deadlines') && !draft && !none && (
        <div className="mt-6 flex items-center gap-3 border-b border-[color:var(--line)] pb-4">
          <Face id="w06" size={40} />
          <span className="min-w-0 flex-1"><strong className="block font-semibold">Drafts before deadlines</strong><span className="text-sm text-[color:var(--soft)]">Every weekday at 9 am, Projects looks for tasks due in 3 days, tomorrow, today or just late, and writes the reminders for you to check. For your own dates that must be met, it puts a first text ready.</span></span>
          <button type="button" className={css.pill} disabled={busy} onClick={() => deadlines()}>Turn on</button>
        </div>
      )}
      <ul className="mt-2 flex flex-col">{jobs.map(row)}</ul>
    </>
  )
}
const day = (d: string): string => new Date(`${d}T06:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
