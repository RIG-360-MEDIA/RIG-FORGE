'use client'

import { cn } from '@/components/ui/cn'

import type { JobFile, Waiting } from './api'
import { Plain, when } from './bits'
import css from './coworkers.module.css'
import Face from './Face'
import { PlanCard } from './Plan'
import QuestionCard, { HelpCard } from './QuestionCard'
import YesCard from './YesCard'

const TITLE: Record<Waiting['kind'], string> = { yes: 'Needs your OK', question: 'Has a question', help: 'Needs you', plan: 'Wants you to see the plan' }

interface WaitCardProps { card: Waiting; hasDevice: boolean; nameOf: (id: string) => string; onDone: () => void; onAddDevice: () => void; onFile: (f: JobFile) => void; /** Shown away from its talk: then it says which job it is and leads there. */ onJob?: (id: string) => void }

/** Everything that waits for the person looks alike and says at once what kind it is, who asks, and until when. */
export default function WaitCard({ card, onJob, nameOf, onDone, ...more }: WaitCardProps) {
  const title = card.undo === null ? TITLE[card.kind] : card.putsBack ? 'Put this back?' : 'Take this back?'
  return (
    <section id={`card-${card.id}`} tabIndex={-1} aria-label={title} className={cn(css.card, css.come)}>
      <p className="mb-2.5 flex flex-wrap items-center gap-x-2 text-[13px] text-[color:var(--soft)]">
        <Face id={card.coworkerId} size={20} />
        <span className="flex-1">{title} · {card.coworker}</span>
        {card.expiresAt && card.kind === 'yes' && <span className="text-[color:var(--faint)]">Ends {when(card.expiresAt)}</span>}
      </p>
      {onJob && (
        <p className="mb-2 text-[13px] text-[color:var(--soft)]">{card.colleague ? <>{card.colleague}&apos;s job: <Plain text={card.goal} /></> : <button type="button" className={cn(css.text, 'max-w-full truncate text-left')} onClick={() => onJob(card.jobId)}>{card.title}</button>}</p>
      )}
      {card.kind === 'yes' && <YesCard card={card} onDone={onDone} {...more} />}
      {card.kind === 'question' && <QuestionCard card={card} onDone={onDone} onFile={more.onFile} />}
      {card.kind === 'help' && <HelpCard card={card} onDone={onDone} />}
      {card.kind === 'plan' && <PlanCard card={card} nameOf={nameOf} onDone={onDone} />}
      {card.task && card.kind === 'yes' && <p className="mt-3 text-xs text-[color:var(--faint)]">{card.coworker} was asked to: <Plain text={card.task} /></p>}
    </section>
  )
}
