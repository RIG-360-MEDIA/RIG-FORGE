'use client'

import { Check, ChevronRight, Minus, RotateCcw } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Plan } from '@/lib/coworkers/plan'

import { api, sayYes, type Waiting } from './api'
import { howLong, Plain, useAct, useReady } from './bits'
import css from './coworkers.module.css'

/** What must be so at the end, in the words of the plan. */
function FinishedWhen({ lines }: { lines: readonly string[] | undefined }) {
  if (!Array.isArray(lines) || lines.length === 0) return null
  return <div className="mt-3 text-sm"><p className="text-[color:var(--soft)]">Finished when</p><ul aria-label="Finished when" className="mt-1 flex flex-col gap-1">{lines.map((l, i) => <li key={i} className="flex gap-3"><span aria-hidden="true" className={css.point} /><span className="min-w-0 break-words"><Plain text={String(l)} /></span></li>)}</ul></div>
}

interface Wanted { steps: Array<{ what: string; check?: string; who?: string }>; needsYes?: string[]; why?: string | null; finishedWhen?: string[]; /** The coworker itself wants the yes, in the middle of its work. */ askFirst?: boolean }

/** The plan before any work: read it, change it, or let them go ahead. */
export function PlanCard({ card, nameOf, onDone }: { card: Waiting; nameOf: (id: string) => string; onDone: () => void }) {
  const [change, setChange] = useState<string | null>(null)
  const { busy, error, act } = useAct(onDone)
  const ready = useReady()
  const plan = card.details as Wanted
  const steps = Array.isArray(plan?.steps) ? plan.steps : []
  const asks = Array.isArray(plan?.needsYes) ? plan.needsYes : []
  const off = busy || !ready
  return (
    <>
      <h2 className="font-semibold">This is how I would do it</h2>
      {plan?.askFirst === true && <p className="mt-0.5 text-sm">It wants your yes for this plan before it goes on.</p>}
      {plan?.why && <p className="mt-0.5 text-sm text-[color:var(--soft)]"><Plain text={plan.why} /></p>}
      <ol aria-label="The steps" className="mt-3 flex flex-col gap-2.5">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span className={css.tick} data-state="number" aria-hidden="true">{i + 1}</span>
            <span className="min-w-0 break-words"><Plain text={s.what} />{s.who && <span className="text-[13px] text-[color:var(--faint)]"> · {nameOf(s.who)}</span>}{s.check && <span className="block text-[13px] text-[color:var(--soft)]">Done when: <Plain text={s.check} /></span>}</span>
          </li>
        ))}
      </ol>
      <FinishedWhen lines={plan?.finishedWhen} />
      {asks.length > 0 && <p className="mt-3 text-sm text-[color:var(--soft)]">Will still ask you before: <Plain text={asks.join(', ')} /></p>}
      {change !== null && (
        <label className={cn(css.label, 'mt-3')}>What should be different?
          <textarea autoFocus rows={3} maxLength={2000} className={css.field} value={change} placeholder="Leave out the second step, and ask Meera first" onChange={(e) => setChange(e.target.value)} />
        </label>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {change === null
          ? <><button type="button" className={cn(css.pill, css.solid)} disabled={off} onClick={() => void act(() => sayYes(card))}>Go ahead</button><button type="button" className={css.pill} disabled={off} onClick={() => setChange('')}>Change something</button></>
          : <><button type="button" className={cn(css.pill, css.solid)} disabled={off || change.trim() === ''} onClick={() => void act(() => api('no', { id: card.id, hash: card.hash, words: change.trim() }))}>Send the change</button><button type="button" className={css.pill} disabled={off} onClick={() => setChange(null)}>Back</button></>}
      </div>
    </>
  )
}

const STATE = { open: 'to do', doing: 'doing now', done: 'done', 'not-possible': 'not possible' } as const

/** The agreed plan with its ticks and the real working time. It stays open while they work and folds away when the job has ended. */
export function PlanBlock({ plan, open, workedMs, nameOf, onAgain }: { plan: Plan; open: boolean; workedMs: number; nameOf: (id: string) => string; onAgain: (step: number, what: string) => void }) {
  const done = plan.steps.filter((s) => s.state === 'done').length
  return (
    <details open={open} className={css.block} key={String(open)}>
      <summary className={css.blockTop}><span className="font-semibold">Plan</span><span className="text-[13px] text-[color:var(--soft)]">{done} of {plan.steps.length} done{workedMs >= 1000 && ` · worked ${howLong(workedMs)}`}</span><ChevronRight size={14} aria-hidden="true" /></summary>
      <ol aria-label="The plan" className="flex flex-col gap-2 pt-2.5">
        {plan.steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span className={css.tick} data-state={s.state} aria-hidden="true">{s.state === 'done' ? <Check size={13} strokeWidth={3} /> : s.state === 'not-possible' ? <Minus size={13} strokeWidth={3} /> : null}</span>
            <span className={cn('min-w-0 break-words text-sm', s.state === 'done' && 'text-[color:var(--soft)]')}>
              <Plain text={s.what} /><span className="sr-only"> ({STATE[s.state]})</span>{s.who && <span className="text-[13px] text-[color:var(--faint)]"> · {nameOf(s.who)}</span>}
              {s.note && <span className="block text-[13px] text-[color:var(--faint)]">{s.state === 'not-possible' && 'Not possible: '}<Plain text={s.note} /></span>}
            </span>
            {(s.state === 'done' || s.state === 'not-possible') && <button type="button" className={css.again} aria-label={`Do step ${i + 1} again`} title="Do this step again" onClick={() => onAgain(i + 1, s.what)}><RotateCcw size={14} aria-hidden="true" /></button>}
          </li>
        ))}
      </ol>
      <FinishedWhen lines={(plan as Plan & { finishedWhen?: string[] }).finishedWhen} />
    </details>
  )
}
