'use client'

import { Check, ChevronRight, Minus, X } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Helper } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'
import Face, { colourOf } from './Face'
import { tableOf } from './parts'
import Steps from './Steps'

function Sign({ helper }: { helper: Helper }) {
  const { state } = helper
  if (state === 'working') return <span className={cn(css.dots, css.tiny)} style={{ color: colourOf(helper.coworkerId) }} aria-hidden="true"><span /><span /><span /></span>
  if (state === 'done') return <span className={css.tick} data-state="done" aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
  if (state === 'you') return <span className={css.dot} data-tone="you" aria-hidden="true" />
  if (state === 'stopped' || state === 'not-mine') return <Minus size={15} aria-hidden="true" className="text-[color:var(--faint)]" />
  if (state === 'failed') return <X size={15} aria-hidden="true" className="text-[color:var(--bad)]" />
  return <span className={css.dot} aria-hidden="true" />
}

/** What came back under a name. A small table is shown as one. */
function Values({ values }: { values: Helper['values'] }) {
  return (
    <dl className="flex flex-col gap-2">{values.map((v) => {
      const table = tableOf(v.value)
      return (
        <div key={v.name}>
          <dt className="text-[13px] text-[color:var(--faint)]"><Plain text={v.name} /></dt>
          <dd className="whitespace-pre-wrap break-words">{table ? <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={v.name}><table className={css.table}><tbody>{table.map((r, y) => <tr key={y}>{r.map((c, x) => <td key={x}><Plain text={c} /></td>)}</tr>)}</tbody></table></div> : <Plain text={v.value} />}</dd>
        </div>
      )
    })}</dl>
  )
}

function Inside({ helper, lead, jobId, onChanged, onAsked }: { helper: Helper; lead: string; jobId: string; onChanged: () => void; onAsked: (card: string) => void }) {
  const { busy, error, act } = useAct(onChanged)
  return (
    <div className="flex flex-col gap-3 pb-3 pl-[42px] pr-1 text-sm">
      {helper.told.map((m, i) => <p key={i} className="break-words"><span className="text-[color:var(--faint)]">{lead} to {helper.coworker}: </span><Plain text={m.words} /></p>)}
      {helper.questions.map((x) => (
        <div key={x.id}>
          <p><span className="text-[color:var(--faint)]">Asked {lead}: </span><Plain text={x.question} /></p>
          <p className="text-[color:var(--soft)]">{x.open ? <>No answer yet. Without one it goes on with: <Plain text={x.guess} /></> : x.answer ? <>{lead}: <Plain text={x.answer} /></> : <>No answer, so it went on with: <Plain text={x.guess} /></>}</p>
        </div>
      ))}
      {helper.steps.length > 0 && <div className="-ml-[15px]"><Steps items={helper.steps.map((step) => ({ step }))} onAsked={onAsked} /></div>}
      {helper.answer && <div><p className="text-[13px] text-[color:var(--faint)]">What came back</p><p className="whitespace-pre-wrap break-words"><Plain text={helper.answer} /></p></div>}
      {helper.values.length > 0 && <Values values={helper.values} />}
      {helper.open && <button type="button" className={cn(css.pill, 'self-start')} disabled={busy} onClick={() => void act(() => api(`jobs/${encodeURIComponent(jobId)}/stop-helper`, { helper: helper.id }))}>Stop {helper.coworker}</button>}
      {error && <p role="alert" className="text-[color:var(--bad)]">{error}</p>}
    </div>
  )
}

interface TeamProps { helpers: readonly Helper[]; all: readonly Helper[]; lead: string; jobId: string; onChanged: () => void; onAsked: (card: string) => void }

function Branch({ helpers, all, lead, jobId, onChanged, onAsked }: TeamProps) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <ul className={css.tree}>
      {helpers.map((h) => {
        const under = all.filter((x) => x.parentId === h.id)
        return (
          <li key={h.id}>
            <button type="button" className={css.leaf} aria-expanded={open === h.id} onClick={() => setOpen(open === h.id ? null : h.id)}>
              <Face id={h.coworkerId} size={30} busy={h.state === 'working'} />
              <span className="min-w-0 flex-1 text-left">
                <span className="flex items-baseline gap-2"><span className="shrink-0 text-sm font-semibold">{h.coworker}</span><span className={cn('min-w-0 truncate text-[13px]', h.state === 'you' ? 'font-medium' : 'text-[color:var(--soft)]')}>{h.line}{h.again > 0 && ', sent back once more'}</span></span>
                <span className={cn('block text-[13px] text-[color:var(--faint)]', open === h.id ? 'whitespace-pre-wrap break-words' : 'truncate')}><Plain text={h.task} /></span>
              </span>
              <Sign helper={h} />
              <ChevronRight size={14} aria-hidden="true" className={css.turn} />
            </button>
            {open === h.id && <Inside helper={h} lead={lead} jobId={jobId} onChanged={onChanged} onAsked={onAsked} />}
            {under.length > 0 && <div className="pl-[42px]"><Branch helpers={under} all={all} lead={h.coworker} jobId={jobId} onChanged={onChanged} onAsked={onAsked} /></div>}
          </li>
        )
      })}
    </ul>
  )
}

/** Who works on what, below the one that asked them. Each opens to its task, its questions, its steps and its answer. */
export default function Team(props: TeamProps) {
  const busy = props.helpers.filter((h) => h.open).length
  return (
    <section aria-label="The team" className={cn(css.block, css.come)}>
      <p className="flex items-baseline gap-2 pb-1"><span className="font-semibold">Team</span><span className="text-[13px] text-[color:var(--soft)]">{busy > 0 ? `${busy} at work` : props.helpers.length === 1 ? 'Finished' : 'All finished'}</span></p>
      <Branch {...props} />
    </section>
  )
}
