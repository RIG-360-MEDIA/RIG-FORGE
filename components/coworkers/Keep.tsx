'use client'

import { useState } from 'react'

import type { HoldScope, HoldView, KEEP_LIMITS, KeepTimes, WouldGo } from '@/lib/coworkers/keep'

import css from './admin.module.css'
import { cn } from '@/components/ui/cn'
import { ask, count, Head, Opening, Pick, Problem, Quiet, Row, Sure, useDo, useLoad, when, type Text } from './admin-bits'

interface Shown { admin: boolean; times: KeepTimes; own: boolean; usual: KeepTimes; limits: typeof KEEP_LIMITS; holds: Array<Text<HoldView>> }
type Part = keyof KeepTimes
const PARTS: ReadonlyArray<{ id: Part; name: string; says: string; none: string; days: readonly number[] }> = [
  { id: 'talkDays', name: 'Finished talks', says: 'What was asked and answered, with its files.', none: 'Until someone deletes them', days: [30, 90, 180, 365, 730, 1825] },
  { id: 'stepDays', name: 'The single steps', says: 'What each tool gave back. The talk and the answer stay.', none: '', days: [7, 30, 90, 180, 365, 730] },
  { id: 'pictureDays', name: 'Pictures of a screen', says: 'What a coworker saw on a computer.', none: '', days: [1, 3, 7, 30, 90] },
  { id: 'fileDays', name: 'Files in a job', says: 'Those you gave and those they made. Saved copies elsewhere stay.', none: 'As long as the talk', days: [7, 30, 90, 180, 365, 730] },
  { id: 'recordDays', name: 'The record', says: 'Who allowed what, and when. Never the words of a job.', none: '', days: [365, 730, 1095, 1825, 2555, 3650] },
]
const time = (d: number): string => (d % 365 === 0 ? count(d / 365, 'year', 'years') : d % 30 === 0 ? count(d / 30, 'month', 'months') : count(d, 'day', 'days'))
const total = (g: WouldGo): number => g.talks + g.steps + g.pictures + g.files + g.lines
const goes = (g: WouldGo): string => ([[g.talks, 'talk', 'talks'], [g.steps, 'job loses its steps', 'jobs lose their steps'], [g.files, 'file', 'files'], [g.pictures, 'picture', 'pictures'], [g.lines, 'line of the record', 'lines of the record']] as const).filter(([n]) => n > 0).map(([n, a, b]) => count(n, a, b)).join(', ')

/** `jobId`: opened from a job, so that one is chosen already. */
export default function Keep({ jobId = '' }: { jobId?: string }) {
  const { data, error, load } = useLoad<Shown>('keep')
  const { busy, error: failed, run } = useDo(load)
  const [draft, setDraft] = useState<KeepTimes | null>(null)
  const [go, setGo] = useState<WouldGo | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  if (!data) return <Opening error={error} />
  const times = draft ?? data.times
  const change = (part: Part, value: string) => {
    const next = { ...times, [part]: value === '' ? null : Number(value) } as KeepTimes
    setDraft(next); setGo(null); setSaid(null)
    void run(async () => setGo((await ask<{ go: WouldGo }>('keep', { what: 'try', times: next })).go))
  }
  const holds = <Holds holds={data.holds} admin={data.admin} jobId={jobId} onChanged={load} />
  const save = () => void run(async () => { await ask('keep', { what: 'set', times, seen: go }); setDraft(null); setGo(null); setSaid('From now on it is kept this way. What is too old goes in the next hours.') })
  return (
    <>
      {/* Opened from a talk: that talk is what the person came for. */}
      {jobId && <div className="mb-9">{holds}</div>}
      <Quiet>What is older than this is deleted for good, a little every hour. A job that still runs, and what is kept on purpose, stays.</Quiet>
      <ul className="mt-2">
        {PARTS.map((p) => {
          const now = times[p.id]
          const days = now === null || p.days.includes(now) ? p.days : [...p.days, now].sort((a, b) => a - b)
          return (
            <Row key={p.id} name={p.name} says={p.says}>
              {data.admin ? <select aria-label={p.name} className={cn(css.field, 'max-w-[15rem]')} disabled={busy} value={now ?? ''} onChange={(e) => change(p.id, e.target.value)}>{p.none && <option value="">{p.none}</option>}{days.map((d) => <option key={d} value={d}>{time(d)}</option>)}</select>
                : <span className="text-sm">{now === null ? p.none : time(now)}</span>}
            </Row>
          )
        })}
      </ul>
      {draft && go && (
        <div role="group" aria-label="What this would delete" className={cn(css.warn, 'mt-4 flex flex-wrap items-center gap-3')}>
          <span className="min-w-[14rem] flex-1 text-sm">{total(go) === 0 ? 'Nothing is old enough to go now.' : `This goes in the next hours and does not come back: ${goes(go)}.`}</span>
          <button type="button" className={cn(css.pill, total(go) > 0 ? css.danger : css.solid)} disabled={busy} onClick={save}>{total(go) > 0 ? 'Yes, delete it' : 'Keep it this way'}</button>
          <button type="button" className={css.pill} disabled={busy} onClick={() => { setDraft(null); setGo(null) }}>Leave it as it was</button>
        </div>
      )}
      {said && <p role="status" className="mt-4 text-sm">{said}</p>}
      <Problem words={failed} />
      {!jobId && holds}
    </>
  )
}

const SCOPES: ReadonlyArray<{ id: HoldScope; name: string }> = [{ id: 'job', name: 'One job' }, { id: 'person', name: 'Everything of one person' }, { id: 'firm', name: 'The whole company' }]

/** What must not go, whatever the times above say: for a court, an audit or a quarrel. */
function Holds({ holds, admin, jobId, onChanged }: { holds: Array<Text<HoldView>>; admin: boolean; jobId: string; onChanged: () => void }) {
  const { data: people } = useLoad<{ targets: { people: Array<{ id: string; name: string }> } | null }>('switches')
  const { data: jobs } = useLoad<{ jobs: Array<{ id: string; title: string }> }>('jobs')
  const { busy, error, run } = useDo(onChanged)
  const [scope, setScope] = useState<HoldScope>('job')
  const [target, setTarget] = useState(jobId)
  const [why, setWhy] = useState('')
  const mine = jobs?.jobs.map((j) => ({ id: j.id, name: j.title })) ?? []
  // An old job of one's own, opened from its talk, may be too old for the list. An admin has a field for the number.
  const known = mine.some((j) => j.id === target)
  const listed = target && !known && !admin ? [{ id: target, name: `Job ${target.slice(0, 8)}` }, ...mine] : mine
  const drop = () => void run(async () => { await ask('keep', { what: 'drop', jobId: target }); setTarget('') })
  return (
    <>
      <Head>Kept on purpose</Head>
      <Quiet>This stays until someone lets it go, whatever the times above say.</Quiet>
      <ul aria-label="Kept on purpose">{holds.map((h) => <Row key={h.id} name={mine.find((j) => j.id === h.target)?.name ?? h.name} says={`${h.why ? `${h.why}. ` : ''}Since ${when(h.at)}, by ${h.by}`}><button type="button" className={css.pill} disabled={busy} onClick={() => void run(() => ask('keep', { what: 'release', id: h.id }))}>Let it go</button></Row>)}</ul>
      <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await ask('keep', { what: 'hold', scope, target: scope === 'firm' ? '' : target, why }); setTarget(''); setWhy('') }) }}>
        <div className="flex flex-wrap gap-3">
          {admin && <Pick label="Keep" value={scope} first={null} from={SCOPES} onPick={(s) => { setScope(s as HoldScope); setTarget('') }} />}
          {scope === 'job' && <Pick label="Which job" value={listed.some((j) => j.id === target) ? target : ''} first="Choose" from={listed} onPick={setTarget} />}
          {admin && scope === 'job' && <label className={cn(css.label, 'min-w-[12rem] flex-1')}>Or the number of a colleague&apos;s job<input className={css.field} value={known ? '' : target} maxLength={100} onChange={(e) => setTarget(e.target.value.trim())} /></label>}
          {scope === 'person' && <Pick label="Whose" value={target} first="Choose" from={people?.targets?.people ?? []} onPick={setTarget} />}
        </div>
        <label className={css.label}>Why<input className={css.field} value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || (scope !== 'firm' && target === '')}>Keep it</button>
          {scope === 'job' && listed.some((j) => j.id === target) && <Sure name="Delete this talk now" sure="Delete this talk with its files? What it did outside stays done." yes="Delete it" danger busy={busy} onYes={drop} />}
        </div>
      </form>
      <Problem words={error} />
    </>
  )
}
