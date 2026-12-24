'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Rule } from '@/lib/coworkers/when'

import { api, type Choices, type Repeat } from './api'
import css from './coworkers.module.css'
import Face from './Face'
import { lastRun, nextTimes } from './lastRun'

const WHY: Record<string, string> = {
  'last-one-still-open': 'Skipped once: the last one is still open.', 'person-left': 'Paused.', 'failed-many-times': 'Paused: it could not finish five times in a row.', 'computer-was-off': 'Skipped once: your PC was off all day.',
  'waiting-for-computer': 'Waiting for your PC to be on.', 'too-many-jobs': 'Waiting: you have 20 jobs open.', 'nothing-due': 'Nothing was due last time.', 'no-such-model': 'Paused: its AI model is gone.', 'no-such-project': 'Paused: you are not on that project any more.', 'no-such-coworker': 'Paused: that coworker is gone.',
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const when = (d: string): string => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
type Every = Rule['every']
const ruleOf = (d: Draft): Rule => (d.every === 'happening' ? { every: d.every } : d.every === 'once' ? { every: d.every, on: d.on, time: d.time } : d.every === 'week' ? { every: d.every, days: d.days, time: d.time } : d.every === 'month' ? { every: d.every, date: d.date, time: d.time } : { every: d.every, time: d.time })
interface Draft { goal: string; coworkerId: string; every: Every; days: number[]; date: number; on: string; time: string; needsComputer: boolean; projectId: string; modelId: string; /** The one being changed. */ id: string | null; kind: Repeat['kind']; /** Undefined: this server has no last day yet. */ endsOn?: string }

const draftOf = (s: Repeat): Draft => ({
  goal: s.goal, coworkerId: s.coworkerId, every: s.rule?.every ?? 'week', days: s.rule?.every === 'week' ? s.rule.days : [1], date: s.rule?.every === 'month' ? s.rule.date : 1, on: s.rule?.every === 'once' ? s.rule.on : '', time: s.rule && s.rule.every !== 'happening' ? s.rule.time : '09:00',
  needsComputer: s.needsComputer, projectId: '', modelId: '', id: s.id, kind: s.kind, ...(s.extras ? { endsOn: s.extras.endsOn ?? '' } : {}),
})
/** Only what the person really changed goes to the server, so nothing else is touched. */
function changed(d: Draft, was: Draft): Record<string, unknown> {
  const own = d.kind === 'job' ? { ...(d.goal.trim() !== was.goal ? { goal: d.goal } : {}), ...(d.coworkerId !== was.coworkerId ? { coworkerId: d.coworkerId } : {}) } : {}
  return { ...own, ...(JSON.stringify(ruleOf(d)) !== JSON.stringify(ruleOf(was)) ? { rule: ruleOf(d) } : {}), ...(d.needsComputer !== was.needsComputer ? { needsComputer: d.needsComputer } : {}), ...(d.endsOn !== was.endsOn ? { endsOn: d.endsOn || null } : {}) }
}

/** Jobs that start by themselves: what, who, when; pause, remove, and what happened last time. */
export default function Repeats({ choices, onJob }: { choices: Choices; onJob: (id: string) => void }) {
  const [list, setList] = useState<Repeat[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api<{ schedules: Repeat[] }>('schedules').then((r) => setList(r.schedules)), [])
  useEffect(() => { load().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }, [load])
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    let ok = true
    await fn().catch((e: unknown) => { ok = false; setError(e instanceof Error ? e.message : 'Something went wrong.') })
    await load().catch(() => {})
    setBusy(false)
    return ok
  }
  const modelId = choices.models[0]?.id ?? ''
  const save = async (d: Draft) => {
    const old = d.id === null ? null : list?.find((s) => s.id === d.id)
    if (old) {
      const change = changed(d, draftOf(old))
      if (Object.keys(change).length === 0 || (await act(() => api('schedules/change', { id: d.id, change })))) setDraft(null)
      return
    }
    if (await act(() => api('schedules', { kind: 'job', goal: d.goal, coworkerId: d.coworkerId, modelId: d.modelId, projectId: d.projectId || null, rule: ruleOf(d), needsComputer: d.needsComputer }))) setDraft(null)
  }
  const deadlines = list?.find((s) => s.kind === 'deadlines')
  const set = (more: Partial<Draft>) => setDraft((d) => d && { ...d, ...more })
  const next = draft ? nextTimes(ruleOf(draft), new Date(), draft.endsOn) : []
  const form = (d: Draft) => (
    <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save(d) }}>
      {d.kind === 'job' && <label className={css.label}>What should get done?<textarea autoFocus required rows={3} maxLength={8000} className={css.field} value={d.goal} placeholder="List late tasks in my projects and draft a reminder for each" onChange={(e) => set({ goal: e.target.value })} /></label>}
      <div className="grid gap-3 sm:grid-cols-2">
        {d.kind === 'job' && <label className={css.label}>Who<select className={css.field} value={d.coworkerId} onChange={(e) => set({ coworkerId: e.target.value })}>{choices.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        {d.id === null && choices.models.length > 1 && <label className={css.label}>AI model<select className={css.field} value={d.modelId} onChange={(e) => set({ modelId: e.target.value })}>{choices.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
        {d.id === null && choices.projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={d.projectId} onChange={(e) => set({ projectId: e.target.value })}><option value="">No project</option>{choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <label className={css.label}>How often<select className={css.field} value={d.every} onChange={(e) => set({ every: e.target.value as Every })}><option value="day">Every day</option><option value="week">Every week</option><option value="month">Every month</option><option value="once">Once</option>{d.every === 'happening' && <option value="happening">When something new is there</option>}</select></label>
        {d.every === 'once' && <label className={css.label}>Date<input required type="date" className={css.field} value={d.on} onChange={(e) => set({ on: e.target.value })} /></label>}
        {d.every === 'month' && <label className={css.label}>Day of the month<input required type="number" min={1} max={31} className={css.field} value={d.date} onChange={(e) => set({ date: Number(e.target.value) })} /></label>}
        {d.every !== 'happening' && <label className={css.label}>Time<input required type="time" className={css.field} value={d.time} onChange={(e) => set({ time: e.target.value.slice(0, 5) })} /></label>}
        {d.endsOn !== undefined && d.every !== 'once' && <label className={css.label}>Last day (may stay empty)<input type="date" className={css.field} value={d.endsOn} onChange={(e) => set({ endsOn: e.target.value })} /></label>}
      </div>
      {d.every === 'week' && (
        <fieldset className="flex flex-wrap gap-1.5"><legend className="sr-only">Days</legend>
          {DAYS.map((name, i) => <button key={name} type="button" aria-pressed={d.days.includes(i + 1)} className={cn(css.pill, css.day, d.days.includes(i + 1) && css.solid)} onClick={() => set({ days: d.days.includes(i + 1) ? d.days.filter((x) => x !== i + 1) : [...d.days, i + 1] })}>{name}</button>)}
        </fieldset>
      )}
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={d.needsComputer} onChange={(e) => set({ needsComputer: e.target.checked })} />Needs my PC: wait until it is on</label>
      {next.length > 0 && <p aria-live="polite" className="text-[13px] text-[color:var(--soft)]">Next: {next.map((d) => when(d.toISOString())).join(' · ')}</p>}
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || (d.every === 'week' && d.days.length === 0)}>Save</button><button type="button" className={css.pill} onClick={() => setDraft(null)}>Cancel</button></span>
    </form>
  )
  const row = (s: Repeat) => {
    if (draft?.id === s.id) return <li key={s.id} className="border-b border-[color:var(--line)] pb-4">{form(draft)}</li>
    const last = lastRun(s.lastJob)
    return (
    <li key={s.id} className="flex items-start gap-3 border-b border-[color:var(--line)] py-4">
      <Face id={s.coworkerId} size={40} />
      <div className="min-w-0 flex-1">
        <h3 className="break-words font-semibold">{s.goal}</h3>
        <p className="text-sm text-[color:var(--soft)]">{s.when}{s.nextAt && ` · next ${when(s.nextAt)}`}{s.status === 'ended' && ' · finished'}</p>
        {last && <p className={cn('text-[13px]', last.needs ? 'font-medium' : 'text-[color:var(--soft)]')}>{last.text}</p>}
        {s.reason && <p className="text-[13px] text-[color:var(--soft)]">{WHY[s.reason] ?? 'Paused.'}</p>}
        <span className="mt-1 flex gap-4 text-[13px]">
          {s.lastJob && <button type="button" className={css.text} onClick={() => onJob(s.lastJob!.id)}>See the last one</button>}
          {s.status !== 'ended' && <button type="button" className={css.text} disabled={busy} onClick={() => setDraft(draftOf(s))}>Change</button>}
          <button type="button" className={css.text} disabled={busy} onClick={() => { if (window.confirm('Remove this repeating job?')) void act(() => api('schedules/remove', { id: s.id })) }}>Remove</button>
        </span>
      </div>
      {s.status !== 'ended' && <input type="checkbox" role="switch" aria-label={`Run: ${s.goal}`} className={css.switch} checked={s.status === 'on'} disabled={busy} onChange={(e) => void act(() => api('schedules/turn', { id: s.id, on: e.target.checked }))} />}
    </li>
    )
  }
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Repeating jobs</h2>
      <p className="mt-2 text-sm text-[color:var(--soft)]">They start by themselves, even when your PC is off. They still ask before anything is sent. Times are Indian time.</p>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {!draft && <button type="button" className={cn(css.pill, css.solid, 'mt-5')} disabled={!modelId} onClick={() => setDraft({ goal: '', coworkerId: choices.coworkers[0]?.id ?? '', every: 'week', days: [1], date: 1, on: '', time: '09:00', needsComputer: false, projectId: '', modelId, id: null, kind: 'job' })}>New repeating job</button>}
      {draft && draft.id === null && form(draft)}
      {list && !deadlines && !draft && modelId && (
        <div className="mt-6 flex items-center gap-3 border-b border-[color:var(--line)] pb-4">
          <Face id="w06" size={40} />
          <span className="min-w-0 flex-1"><strong className="block font-semibold">Drafts before deadlines</strong><span className="text-sm text-[color:var(--soft)]">Every weekday at 9 am, Projects looks for tasks due in 3 days, tomorrow, today or just late, and writes the reminders for you to check.</span></span>
          <button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => api('schedules', { kind: 'deadlines', goal: '', coworkerId: 'w06', modelId, projectId: null, rule: { every: 'week', days: [1, 2, 3, 4, 5], time: '09:00' }, needsComputer: false }))}>Turn on</button>
        </div>
      )}
      <ul className="mt-2 flex flex-col">{list?.map(row)}</ul>
    </div>
  )
}
