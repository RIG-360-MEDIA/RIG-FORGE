'use client'

import { useEffect, useState, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'
import type { FormDraft } from '@/lib/coworkers/say-form'
import type { READY_JOBS } from '@/lib/coworkers/schedules-ready'
import type { Extras } from '@/lib/coworkers/standing-set'
import type { Rule } from '@/lib/coworkers/when'

import { api, type Choices, explain, TOO_LONG } from './api'
import css from './coworkers.module.css'
import FolderPick, { OutsideToo } from './FolderPick'
import { nextTimes } from './lastRun'
import ModelPick from './ModelPick'
import { extrasOf, MISSING, ofExtras, often, oftenOf, ofRule, ofSentence, ruleOf, type Draft, withChange } from './repeatDraft'
import { HAPPENS, MODES } from './repeatWords'

/** As much as a job may be told in one go. */
const MOST = 8000
type Ready = Pick<(typeof READY_JOBS)[number], 'id' | 'name' | 'what' | 'asks' | 'needs'>
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const EVERY: Array<[string, string]> = [['day', 'Every day'], ['week', 'Every week'], ['week-2', 'Every second week'], ['month', 'Every month'], ['month-2', 'Every second month'], ['month-3', 'Every 3 months'], ['month-6', 'Every 6 months'], ['month-12', 'Every year'], ['once', 'Once'], ['happening', 'When something new comes in']]
const NTH: Array<[Draft['nth'], string]> = [['', 'On a date'], ['1', 'On the first'], ['2', 'On the second'], ['3', 'On the third'], ['4', 'On the fourth'], ['last', 'On the last']]
const NTH_DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const at = (d: string): string => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The next dates. Quiet hours move them, and only the server knows how; without them the page works them out at once. */
function useNext(d: Draft): { next: string[]; why: string | null } {
  const [rule, extras] = [ruleOf(d), extrasOf(d)]
  const quick = extras.quiet ? null : nextTimes(rule, new Date(), extras.endsOn ?? '', Math.min(3, extras.times || 3)).map((x) => x.toISOString())
  const ask = JSON.stringify({ what: 'dates', rule, extras: { endsOn: extras.endsOn, quiet: extras.quiet, times: extras.times, onlyIf: extras.onlyIf } })
  const [told, setTold] = useState<{ next: string[]; why: string | null }>({ next: [], why: null })
  // When no date is left, the server says why it could not be saved.
  const slow = quick === null || quick.length === 0
  useEffect(() => {
    if (!slow) return
    let over = false
    const t = setTimeout(() => { api<{ next: string[]; why: string | null }>('schedules/form', JSON.parse(ask)).then((r) => { if (!over) setTold({ next: r.next, why: r.why }) }, () => { if (!over) setTold({ next: [], why: null }) }) }, 300)
    return () => { over = true; clearTimeout(t) }
  }, [slow, ask])
  return slow ? told : { next: quick, why: null }
}

/** One sentence or a ready-made one fills in the form. Nothing is saved by it. */
function Begin({ onSentence, onReady }: { onSentence: (f: FormDraft) => void; onReady: (r: { goal: string; coworkerId: string; rule: Rule; extras: Extras }) => void }) {
  const [words, setWords] = useState('')
  const [ready, setReady] = useState<Ready[]>([])
  const [one, setOne] = useState<Ready | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api<{ ready: Ready[] }>('schedules/form').then((r) => setReady(r.ready), () => {}) }, [])
  const run = (fn: () => Promise<void>) => { setError(null); void fn().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }
  const say = () => run(async () => { if (words.trim()) onSentence(await api<FormDraft>('schedules/form', { what: 'sentence', sentence: words })) })
  const take = (r: Ready) => run(async () => { onReady(await api('schedules/form', { what: 'ready', id: r.id, answers })); setOne(null) })
  return (
    <div className="flex flex-col gap-3 pb-1">
      <label className={css.label}>Say it in one sentence, or fill in the form
        <span className={css.answer}><input aria-label="Say it in one sentence" maxLength={2000} placeholder="Every Monday at 9 look for new school tenders" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); say() } }} /><button type="button" className={css.pill} disabled={!words.trim()} onClick={say}>Fill in</button></span>
      </label>
      {ready.length > 0 && (
        <details>
          <summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>Ready-made ones</summary>
          <div className={cn(css.chips, 'pt-2')}>{ready.map((r) => <button key={r.id} type="button" title={r.what} aria-pressed={one?.id === r.id} className={css.chip} onClick={() => { setOne(r); setAnswers({}) }}>{r.name}</button>)}</div>
          {one && (
            <div role="group" aria-label={one.name} className={cn(css.block, 'mt-3 flex max-w-none flex-col gap-3')}>
              <p className="text-sm">{one.what}{one.needs === 'mail' && ' It needs your Google mail.'}{one.needs === 'admin' && ' It needs an admin account.'}</p>
              {one.asks.map((a) => <label key={a.key} className={css.label}>{a.ask}<input className={css.field} maxLength={1000} placeholder={a.example} value={answers[a.key] ?? ''} onChange={(e) => setAnswers({ ...answers, [a.key]: e.target.value })} /></label>)}
              <button type="button" className={cn(css.pill, 'self-start')} disabled={one.asks.some((a) => !answers[a.key]?.trim())} onClick={() => take(one)}>Fill in the form</button>
            </div>
          )}
        </details>
      )}
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}
    </div>
  )
}

interface FormProps { /** Files for every run stand here while it is made. */ children?: ReactNode; draft: Draft; choices: Choices; busy: boolean; onChange: (d: Draft) => void; onSave: (mayCost: boolean) => void; onCancel: () => void; /** Files go along with every run. */ withFiles?: boolean; /** Goes up when the server asked for a yes to the cost. */ asked?: number }
export default function RepeatForm({ draft: d, choices, busy, onChange, onSave, onCancel, withFiles = false, asked = 0, children }: FormProps) {
  const [missing, setMissing] = useState<FormDraft['missing']>([])
  const [told, setTold] = useState<Pick<FormDraft, 'timeChoices' | 'tooOften'>>({ timeChoices: [], tooOften: false })
  const [hold, setHold] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const { next, why } = useNext(d)
  const set = (more: Partial<Draft>, answers?: FormDraft['missing'][number]) => { if (answers) setMissing((m) => m.filter((x) => x !== answers && x !== 'when')); onChange(withChange(d, more)) }
  const extra = d.mode !== '' || d.doneWhen !== '' || d.endsOn !== '' || d.times !== '' || d.quietFrom !== '' || d.rupees !== '' || d.minutes !== ''
  const long = d.goal.trim().length > MOST
  return (
    <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); if (!long) onSave(agreed) }}>
      {d.id === null && <Begin
        onSentence={(f) => { setMissing(f.missing); setTold(f); onChange(ofSentence(d, f)) }}
        onReady={(r) => { setMissing([]); onChange({ ...d, ...ofRule(r.rule), ...ofExtras(r.extras), goal: r.goal, coworkerId: choices.coworkers.some((c) => c.id === r.coworkerId) ? r.coworkerId : d.coworkerId }) }} />}
      {missing.length > 0 && <p role="status" className={css.warn}>Your sentence does not say {missing.map((m) => MISSING[m]).join(', or ')}. Please check it below.{told.tooOften && ' Every day is the most often it can be.'}</p>}
      {told.timeChoices.length > 0 && missing.includes('time') && <div role="group" aria-label="Which time?" className="flex flex-wrap items-center gap-2 text-sm">Which time?{told.timeChoices.map((t) => <button key={t} type="button" className={css.chip} onClick={() => set({ time: t }, 'time')}>{t}</button>)}</div>}
      {d.kind === 'job' && <label className={css.label}>What should get done?<textarea autoFocus={d.id !== null} required rows={3} className={css.field} value={d.goal} placeholder="List late tasks in my projects and draft a reminder for each" onChange={(e) => set({ goal: e.target.value }, 'goal')} /></label>}
      {long && <p role="alert" className="text-sm text-[color:var(--bad)]">{TOO_LONG}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {d.kind === 'job' && <label className={css.label}>Who<select className={css.field} value={d.coworkerId} onChange={(e) => set({ coworkerId: e.target.value })}>{choices.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        {d.id === null && choices.projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={d.projectId} onChange={(e) => set({ projectId: e.target.value })}><option value="">No project</option>{choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <label className={css.label}>How often<select className={css.field} value={oftenOf(d)} onChange={(e) => set(often(d, e.target.value), 'when')}>{EVERY.filter(([id]) => d.kind === 'job' || id !== 'happening').map(([id, name]) => <option key={id} value={id}>{name}</option>)}{!EVERY.some(([id]) => id === oftenOf(d)) && <option value={oftenOf(d)}>Every {d.each} months</option>}</select></label>
        {d.every === 'happening' && <label className={css.label}>What must come in<select className={css.field} value={d.onlyIf} onChange={(e) => set({ onlyIf: e.target.value as Draft['onlyIf'] })}>{HAPPENS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
        {d.every === 'happening' && d.onlyIf === 'drive-file' && <FolderPick name={d.folder} id={d.folderId} onPick={(folder, folderId) => set({ folder, folderId })} />}
        {d.every === 'once' && <label className={css.label}>Date<input required type="date" className={css.field} value={d.on} onChange={(e) => set({ on: e.target.value }, 'date')} /></label>}
        {d.every === 'month' && <label className={css.label}>Which day<select className={css.field} value={d.nth} onChange={(e) => set({ nth: e.target.value as Draft['nth'] }, 'date')}>{NTH.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
        {d.every === 'month' && d.nth !== '' && <label className={css.label}>Day of the week<select className={css.field} value={d.nthDay} onChange={(e) => set({ nthDay: e.target.value }, 'date')}>{NTH_DAY.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}<option value="working">Working day</option></select></label>}
        {d.every === 'month' && d.nth === '' && <label className={css.label}>Day of the month<input required type="number" min={1} max={31} className={css.field} value={d.date} onChange={(e) => set({ date: Number(e.target.value) }, 'date')} /></label>}
        {d.every !== 'happening' && <label className={css.label}>Time<input required type="time" className={css.field} value={d.time} onChange={(e) => set({ time: e.target.value.slice(0, 5) }, 'time')} /></label>}
      </div>
      {d.every === 'happening' && d.onlyIf === 'event' && <OutsideToo on={d.outsideToo} onTurn={(outsideToo) => set({ outsideToo })} />}
      {d.every === 'week' && (
        <fieldset className="flex flex-wrap gap-1.5"><legend className="sr-only">Days</legend>
          {DAYS.map((name, i) => <button key={name} type="button" aria-pressed={d.days.includes(i + 1)} className={cn(css.pill, css.day, d.days.includes(i + 1) && css.solid)} onClick={() => set({ days: d.days.includes(i + 1) ? d.days.filter((x) => x !== i + 1) : [...d.days, i + 1] }, 'days')}>{name}</button>)}
        </fieldset>
      )}
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={d.needsComputer} onChange={(e) => set({ needsComputer: e.target.checked })} />Needs my PC: wait until it is on</label>
      <details open={extra || undefined}>
        <summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>More choices</summary>
        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          <label className={cn(css.label, 'sm:col-span-2')}>How far may it go?<select className={css.field} value={d.mode} onChange={(e) => set({ mode: e.target.value as Draft['mode'] })}>{MODES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          {d.kind === 'job' && <label className={cn(css.label, 'sm:col-span-2')}>Finished for good when (may stay empty)<input minLength={3} maxLength={500} className={css.field} value={d.doneWhen} placeholder="The tender has closed" onChange={(e) => set({ doneWhen: e.target.value })} /></label>}
          {d.every !== 'once' && <label className={css.label}>Last day (may stay empty)<input type="date" className={css.field} value={d.endsOn} onChange={(e) => set({ endsOn: e.target.value })} /></label>}
          {d.every !== 'once' && <label className={css.label}>Only so many times (may stay empty)<input type="number" min={1} max={999} className={css.field} value={d.times} onChange={(e) => set({ times: e.target.value })} /></label>}
          <label className={css.label}>Quiet hours from<input type="time" required={d.quietTo !== ''} className={css.field} value={d.quietFrom} onChange={(e) => set({ quietFrom: e.target.value.slice(0, 5) })} /></label>
          <label className={css.label}>until<input type="time" aria-label="Quiet hours until" required={d.quietFrom !== ''} className={css.field} value={d.quietTo} onChange={(e) => set({ quietTo: e.target.value.slice(0, 5) })} /></label>
          {d.kind === 'job' && <label className={css.label}>Each run may cost at most, in ₹ (may stay empty)<input type="number" min={1} max={100000} className={css.field} value={d.rupees} onChange={(e) => set({ rupees: e.target.value })} /></label>}
          {d.kind === 'job' && <label className={css.label}>Each run may work at most, in minutes (may stay empty)<input type="number" min={1} max={600} className={css.field} value={d.minutes} onChange={(e) => set({ minutes: e.target.value })} /></label>}
        </div>
      </details>
      {children}
      {d.id === null && (choices.models.length > 1 || asked > 0) && <div className="flex flex-wrap items-center gap-2"><ModelPick coworkerId={d.coworkerId} goal={d.goal} files={withFiles} value={d.modelId} onPick={(modelId) => set({ modelId })} onHold={setHold} onAgreed={setAgreed} asked={asked} /></div>}
      {d.every === 'happening' && d.id === null && d.mode !== 'watch' && d.mode !== 'look' && <p className="text-[13px] text-[color:var(--soft)]">For the first two weeks it only writes what it would do. Nothing is sent or changed.</p>}
      {why && d.goal !== '' && <p role="status" className="text-[13px] text-[color:var(--bad)]">{explain(why)}</p>}
      {next.length > 0 && <p aria-live="polite" className="text-[13px] text-[color:var(--soft)]">Next: {next.map(at).join(' · ')}</p>}
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || hold || (d.every === 'week' && d.days.length === 0)}>Save</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}
