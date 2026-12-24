'use client'

import type { Job } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'

type Aside = Job['asides'][number]

/** A question beside the job, with its answer. It looks different from the talk, because the coworker never sees it. */
export default function Beside({ aside, coworker, open, onAskThem }: { aside: Aside; coworker: string; open: boolean; onAskThem: (question: string) => void }) {
  return (
    <section aria-label="A side question" className={css.beside}>
      <p className="text-xs text-[color:var(--faint)]">Just asked. The job goes on.</p>
      <p className="break-words font-medium"><Plain text={aside.question} /></p>
      {aside.state === 'waiting'
        ? <p role="status" className="flex items-center gap-2 pt-1 text-[color:var(--soft)]"><span className={css.dots} aria-hidden="true"><span /><span /><span /></span><span className="sr-only">Looking for the answer</span></p>
        : <p className="whitespace-pre-wrap break-words pt-0.5 text-[color:var(--soft)]"><Plain text={aside.answer ?? ''} /></p>}
      {open && aside.state !== 'waiting' && (aside.byCode || aside.state === 'failed') && <button type="button" className={`${css.text} text-[13px]`} onClick={() => onAskThem(aside.question)}>Ask {coworker} itself</button>}
    </section>
  )
}
