import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, ApiError, type Line } from './api'
import { Plain, Trouble } from './bits'
import Changed from './Changed'
import css from './coworkers.module.css'
import SkillTrial from './SkillTrial'
import type { Waits } from './skillWords'

/** These do not forbid it: the person may use it all the same. */
const STILL = ['not-tried-yet', 'trial-is-running', 'trial-did-not-work']
interface Props { skill: Waits; jobs: readonly Line[]; onDone: () => Promise<void>; onJob: (id: string) => void }

/** A skill a coworker wrote. The person sees what changes and what gets lost, may try it on old jobs, and decides. */
export default function SkillWaits({ skill: s, jobs, onDone, onJob }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [anyway, setAnyway] = useState(false)
  /** No old job fits by itself, so the person names one. */
  const [pick, setPick] = useState<string | null>(null)
  const done = jobs.filter((j) => j.status === 'done')
  const act = (path: string, body: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    void api(path, body).then(() => { setPick(null); setAnyway(false) }, (e: unknown) => {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
      if (e instanceof ApiError && STILL.includes(e.why)) setAnyway(true)
      if (e instanceof ApiError && e.why === 'no-job-fits') setPick(done[0]?.id ?? '')
    }).then(onDone).catch(() => {}).finally(() => setBusy(false))
  }
  const lost = [...(s.lost?.missing ?? []), ...(s.lost?.weaker ?? []).map((w) => `${w.was} → ${w.now}`)]
  return (
    <article aria-label={s.name} className={cn(css.card, css.wide, 'mt-4')}>
      <p className="pb-1 text-[13px] text-[color:var(--soft)]">A coworker wrote this down{s.learnedFrom && <> after <Plain text={s.learnedFrom} /></>}{s.fromOutside && '. It had read text from a website, file or email, so check it'}{s.jobId && <> · <button type="button" className={css.text} onClick={() => onJob(s.jobId!)}>Open that job</button></>}</p>
      <h3 className="break-words font-semibold"><Plain text={s.name} /></h3>
      <p className="break-words text-sm text-[color:var(--soft)]"><Plain text={s.useWhen} /></p>
      {s.why && <p className="mt-1 break-words text-sm">Why: <Plain text={s.why} /></p>}
      {s.replaces !== null && s.changed.length > 0
        ? <><p className="mt-3 text-[13px] text-[color:var(--soft)]">{s.replaces === 'me' ? 'It changes your skill of the same name. Only these lines are different:' : `You already have one of this name from ${s.replaces === 'forge' ? 'Forge' : 'your company'}. Only these lines are different:`}</p><Changed lines={s.changed} /><details className={css.fold}><summary>All of it</summary><p className="whitespace-pre-wrap break-words pt-1 text-sm"><Plain text={s.steps} /></p></details></>
        : <p className="whitespace-pre-wrap break-words pt-2 text-sm"><Plain text={s.steps} /></p>}
      {(lost.length > 0 || s.muchShorter) && <div className={css.warn}><p className="font-medium">{lost.length > 0 ? 'These rules are gone or weaker' : 'It is much shorter than before'}</p>{lost.length > 0 && <ul className="list-disc pl-5">{lost.map((l, i) => <li key={i} className="break-words"><Plain text={l} /></li>)}</ul>}</div>}
      {s.hints.length > 0 && <ul aria-label="Worth a look" className="mt-2 flex flex-col gap-1 text-[13px] text-[color:var(--soft)]">{s.hints.map((h, i) => <li key={i} className="break-words"><Plain text={h} /></li>)}</ul>}
      {s.trial && <SkillTrial trial={s.trial} />}
      <Trouble words={error} />
      {pick !== null && done.length > 0 && <label className={cn(css.label, 'mt-3')}>Try it on this job<select className={css.field} value={pick} onChange={(e) => setPick(e.target.value)}>{done.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</select></label>}
      <span className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => act('shelf', { what: 'use', id: s.id, seen: s.steps, anyway })}>{anyway ? 'Use it anyway' : 'Use it'}</button>
        {s.trial?.state !== 'running' && <button type="button" className={css.pill} disabled={busy} onClick={() => act('shelf', { what: 'try', id: s.id, jobIds: pick ? [pick] : null })}>{s.trial ? 'Try it again' : 'Try it out'}</button>}
        <button type="button" className={css.pill} disabled={busy} onClick={() => act('skills/change', { id: s.id, what: 'drop', seen: s.steps })}>Throw away</button>
      </span>
    </article>
  )
}
