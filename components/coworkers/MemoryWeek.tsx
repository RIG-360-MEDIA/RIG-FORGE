'use client'

import { cn } from '@/components/ui/cn'
import type { WeekAnswer, WeekAsk, WeekKind } from '@/lib/coworkers/memory-week'

import { api, type Sent } from './api'
import { Plain, SOFT } from './bits'
import css from './coworkers.module.css'
import { spanOf } from './noteWords'

const BUTTON: Record<WeekAnswer, Partial<Record<WeekKind, string>>> = {
  keep: { wrong: 'It is right', ended: 'Yes, it is over', same: 'They are different', unused: 'Keep it' }, forget: { wrong: 'Forget it', ended: 'Forget it', unused: 'Forget it' },
  'still-true': { ended: 'It is still true' }, one: { same: 'Keep only the newer one' },
}
const FOR: Record<string, string> = { firm: 'For the whole company', project: 'For the project' }

/** At most three small questions a week. Without one there is nothing here at all. */
export default function MemoryWeek({ asks, busy, act }: { asks: ReadonlyArray<Sent<WeekAsk>>; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  if (asks.length === 0) return null
  return (
    <section aria-label="Small questions about your memory" className="mt-5 flex flex-col gap-3">
      {asks.map((a) => (
        <article key={a.id} className={cn(css.card, css.wide)}>
          <h3 className="font-medium"><Plain text={a.question} /></h3>
          {a.notes.map((n) => <p key={n.id} className="mt-2 break-words text-sm"><Plain text={`${n.topic}: ${n.text}`} /><span className={`block ${SOFT}`}>{[FOR[n.scope], n.until ? spanOf(null, n.until) : null].filter(Boolean).join(' · ')}</span></p>)}
          <span className="mt-3 flex flex-wrap gap-2">{a.answers.map((x, i) => <button key={x} type="button" className={cn(css.pill, i === 0 && css.solid)} disabled={busy} onClick={() => void act(() => api('notes/week', { id: a.id, answer: x }))}>{BUTTON[x][a.kind] ?? 'Keep it'}</button>)}</span>
        </article>
      ))}
    </section>
  )
}
