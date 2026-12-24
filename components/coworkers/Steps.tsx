'use client'

import { Check, ChevronRight, CircleHelp, Minus, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { StepResult } from '@/lib/coworkers/step-result'
import { stepsLine } from '@/lib/coworkers/steps-line'

import { api, type Step } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'
import FileChanges from './FileChanges'
import Meeting from './Meeting'

const STEP: Record<string, string> = { refused: 'Not allowed', rejected: 'You said no', expired: 'Waited too long', failed: 'Did not work', unsure: 'Not sure it happened: please check', cancelled: 'Cancelled', approved: 'You said OK', running: 'Doing it now' }
/** Reasons that say more than the status does. */
const WHY: Record<string, string> = { 'done-by-person': 'You did it yourself', 'said-no': 'You had already said no to this', 'no-web-now': 'You had already said no to looks like this', 'changed-since': 'Not done, because it was changed since' }
const short = (t: string): string => (t.length > 240 ? `${t.slice(0, 240)}…` : t)

function CameBack({ id }: { id: string }) {
  const [got, setGot] = useState<Pick<StepResult, 'text' | 'more' | 'hidden' | 'changes'> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api<StepResult>(`steps/${encodeURIComponent(id)}`).then(setGot, (e: unknown) => setError(e instanceof Error ? e.message : 'This could not be opened.')) }, [id])
  if (error) return <p role="alert" className="ml-6 py-1 text-[13px] text-[color:var(--bad)]">{error}</p>
  if (got?.changes) return <div className="ml-6 pb-2"><FileChanges changes={got.changes} /></div>
  return (
    <div role="region" aria-label="What came back" tabIndex={0} className={css.back}>
      {got === null ? 'Opening' : got.text.trim() === '' ? 'Nothing came back.' : <Plain text={got.text} />}
      {got && (got.more || got.hidden) && <p className="pt-2 text-xs text-[color:var(--faint)]">{[got.more && 'This is only the start of it.', got.hidden && 'Passwords and codes are hidden.'].filter(Boolean).join(' ')}</p>}
    </div>
  )
}

/** The change back waits on a card: the person sees exactly what happens and says yes to it. `id`: the step to turn round. */
function Undo({ id, summary, words, onAsked }: { id: string; summary: string; words: string; onAsked: (card: string) => void }) {
  const { busy, error, act } = useAct(() => {})
  return (
    <span className="flex max-w-[45%] shrink-0 flex-col items-start">
      <button type="button" className={cn(css.text, 'text-[13px]')} aria-label={`${words}: ${short(summary)}`} disabled={busy} onClick={() => void act(async () => onAsked((await api<{ id: string }>('steps/undo', { id })).id))}>{words}</button>
      {error && <span role="alert" className="text-[13px] text-[color:var(--bad)]">{error}</span>}
    </span>
  )
}

function StepLine({ step, onAsked }: { step: Step; onAsked: (card: string) => void }) {
  const [open, setOpen] = useState(false)
  const good = step.status === 'done'
  const Icon = good ? Check : step.status === 'running' || step.status === 'approved' ? Minus : step.status === 'unsure' ? CircleHelp : X
  const inside = (
    <>
      <Icon size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="min-w-0 break-words text-left">{short(step.summary)}{!good && STEP[step.status] && <span className="text-[color:var(--ink)]"> · {WHY[step.reason ?? ''] ?? STEP[step.status]}{step.words && <>: <Plain text={step.words} /></>}</span>}{step.seen?.words && <span> · {step.seen.words}</span>}{step.seen?.planted && <span className="block font-medium text-[color:var(--ink)]">It held words written for AI programs, not for you. Forge left them out. Be careful with the rest of it.</span>}{step.undone && <span className="text-[color:var(--ink)]"> · Taken back</span>}{step.proof && <span className="block text-xs text-[color:var(--faint)]"><Plain text={step.proof} /></span>}</span>
    </>
  )
  const undo = step.canUndo ? <Undo id={step.id} summary={step.summary} words="Undo" onAsked={onAsked} /> : step.undone && step.putBack && <Undo id={step.putBack} summary={step.summary} words="Put it back" onAsked={onAsked} />
  if (!step.hasResult) return <li className="flex items-start"><span className={css.step}>{inside}</span>{undo}</li>
  return (
    <li>
      <span className="flex items-start">
      <button type="button" className={css.step} aria-expanded={open} title="See what came back" onClick={() => setOpen(!open)}>{inside}<span className="sr-only">See what came back</span><ChevronRight size={13} aria-hidden="true" className="mt-1 shrink-0" /></button>
      {undo}
      </span>
      {open && <CameBack id={step.id} />}
    </li>
  )
}

/** What a coworker could not take out of a ZIP file. The person should know, so it is never folded away. */
const LeftInside = ({ left }: { left: ReadonlyArray<{ name: string; why: string }> }) => (
  <div className="py-1 pl-[15px] text-[13px] text-[color:var(--soft)]">
    <p>Left inside the ZIP file:</p>
    <ul aria-label="Left inside the ZIP file">{left.slice(0, 5).map((x, i) => <li key={i} className="break-words"><span className="text-[color:var(--ink)]"><Plain text={x.name} /></span>: <Plain text={x.why} /></li>)}</ul>
    {left.length > 5 && <p>and {left.length - 5} more</p>}
  </div>
)

export type StepItem = { step: Step } | { aside: string; key: string }

/** What went fine folds into one quiet line. What was sent, with its proof, and what did not go as planned always stay in sight. */
export default function Steps({ items, onAsked, onTell }: { items: readonly StepItem[]; /** A card to take something back is there. */ onAsked: (card: string) => void; /** Says something to the coworker. */ onTell?: (text: string) => void }) {
  const steps = items.flatMap((i) => ('step' in i ? [i.step] : []))
  const fine = steps.filter((s) => s.status === 'done' && !s.proof && !s.seen?.planted)
  const planted = steps.filter((s) => s.status === 'done' && !s.proof && s.seen?.planted)
  const sent = steps.filter((s) => s.status === 'done' && s.proof)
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
            {items.map((i) => ('aside' in i ? <li key={i.key} className="py-1 pl-[15px] text-[13px]"><Plain text={i.aside} /></li> : fine.includes(i.step) ? <StepLine key={i.step.id} step={i.step} onAsked={onAsked} /> : null))}
          </ol>
        </details>
      )}
      {sent.length > 0 && <ol aria-label="What was sent" className={cn(fine.length > 0 && 'pt-0.5')}>{sent.map((s) => <StepLine key={s.id} step={s} onAsked={onAsked} />)}</ol>}
      {planted.length > 0 && <ol aria-label="Be careful with these" className="pt-0.5">{planted.map((s) => <StepLine key={s.id} step={s} onAsked={onAsked} />)}</ol>}
      {steps.filter((s) => s.seen?.left).map((s) => <LeftInside key={s.id} left={s.seen!.left!} />)}
      {steps.filter((s) => s.seen?.meeting).map((s) => <Meeting key={s.id} step={s.id} onTell={onTell} />)}
      {odd.length > 0 && <ol aria-label="Not done as asked" className={cn(fine.length > 0 && 'pt-0.5')}>{odd.map((s) => <StepLine key={s.id} step={s} onAsked={onAsked} />)}</ol>}
    </>
  )
}
