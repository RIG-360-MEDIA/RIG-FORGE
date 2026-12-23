'use client'

import { Check, ChevronRight, CircleHelp, Minus, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { stepsLine } from '@/lib/coworkers/steps-line'

import { api, type Step } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'

const STEP: Record<string, string> = { refused: 'Not allowed', rejected: 'You said no', expired: 'Waited too long', failed: 'Did not work', unsure: 'Not sure it happened: please check', cancelled: 'Cancelled', approved: 'You said OK', running: 'Doing it now' }
/** Reasons that say more than the status does. */
const WHY: Record<string, string> = { 'done-by-person': 'You did it yourself', 'said-no': 'You had already said no to this' }
const short = (t: string): string => (t.length > 240 ? `${t.slice(0, 240)}…` : t)

function CameBack({ id }: { id: string }) {
  const [got, setGot] = useState<{ text: string; more: boolean; hidden: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api<{ text: string; more: boolean; hidden: boolean }>(`steps/${encodeURIComponent(id)}`).then(setGot, (e: unknown) => setError(e instanceof Error ? e.message : 'This could not be opened.')) }, [id])
  if (error) return <p role="alert" className="ml-6 py-1 text-[13px] text-[color:var(--bad)]">{error}</p>
  return (
    <div role="region" aria-label="What came back" tabIndex={0} className={css.back}>
      {got === null ? 'Opening' : got.text.trim() === '' ? 'Nothing came back.' : <Plain text={got.text} />}
      {got && (got.more || got.hidden) && <p className="pt-2 text-xs text-[color:var(--faint)]">{[got.more && 'This is only the start of it.', got.hidden && 'Passwords and codes are hidden.'].filter(Boolean).join(' ')}</p>}
    </div>
  )
}

function StepLine({ step }: { step: Step }) {
  const [open, setOpen] = useState(false)
  const good = step.status === 'done'
  const Icon = good ? Check : step.status === 'running' || step.status === 'approved' ? Minus : step.status === 'unsure' ? CircleHelp : X
  const inside = (
    <>
      <Icon size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="min-w-0 break-words text-left">{short(step.summary)}{!good && STEP[step.status] && <span className="text-[color:var(--ink)]"> · {WHY[step.reason ?? ''] ?? STEP[step.status]}{step.words && <>: <Plain text={step.words} /></>}</span>}</span>
    </>
  )
  if (!step.hasResult) return <li className={css.step}>{inside}</li>
  return (
    <li>
      <button type="button" className={css.step} aria-expanded={open} title="See what came back" onClick={() => setOpen(!open)}>{inside}<span className="sr-only">See what came back</span><ChevronRight size={13} aria-hidden="true" className="mt-1 shrink-0" /></button>
      {open && <CameBack id={step.id} />}
    </li>
  )
}

export type StepItem = { step: Step } | { aside: string; key: string }

/** What went fine folds into one quiet line. What did not go as planned always stays in sight. */
export default function Steps({ items }: { items: readonly StepItem[] }) {
  const steps = items.flatMap((i) => ('step' in i ? [i.step] : []))
  const fine = steps.filter((s) => s.status === 'done')
  const odd = steps.filter((s) => s.status !== 'done' && s.status !== 'running')
  const asides = items.flatMap((i) => ('aside' in i ? [i.aside] : []))
  const last = asides.at(-1)
  return (
    <>
      {fine.length === 0 && asides.map((a, i) => <p key={i} className="py-0.5 pl-[15px] text-[13px] text-[color:var(--soft)]"><Plain text={a} /></p>)}
      {fine.length > 0 && (
        <details>
          <summary className={css.fold}><span className="min-w-0 text-left">{stepsLine(fine)}</span>{last && <span className={css.last}> · {last}</span>}<ChevronRight size={13} aria-hidden="true" className="shrink-0" /></summary>
          <ol aria-label="What was done" className="pb-1 pt-0.5">
            {items.map((i) => ('aside' in i ? <li key={i.key} className="py-1 pl-[15px] text-[13px]"><Plain text={i.aside} /></li> : i.step.status === 'done' ? <StepLine key={i.step.id} step={i.step} /> : null))}
          </ol>
        </details>
      )}
      {odd.length > 0 && <ol aria-label="Not done as asked" className={cn(fine.length > 0 && 'pt-0.5')}>{odd.map((s) => <StepLine key={s.id} step={s} />)}</ol>}
    </>
  )
}
