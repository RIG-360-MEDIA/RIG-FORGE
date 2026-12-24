import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { MeetingNotes } from '@/lib/coworkers/meeting-notes'

import { api } from './api'
import { Plain, Trouble } from './bits'
import css from './coworkers.module.css'

const KINDS = [['decision', 'Decided'], ['action', 'To do'], ['question', 'Still open']] as const

/** The words the person sends for the lines they ticked. Each task gets its own card. */
export const tasksOf = (lines: MeetingNotes['lines']): string => `Make tasks of these actions:\n${lines.map((l) => `- ${l.what} (who: ${l.who ?? 'not said'}, by: ${l.by ?? 'not said'})`).join('\n')}`

function Notes({ notes, onTell }: { notes: MeetingNotes; onTell?: (text: string) => void }) {
  const [ticked, setTicked] = useState<readonly number[]>([])
  const tick = (i: number, on: boolean) => setTicked(on ? [...ticked, i] : ticked.filter((x) => x !== i))
  if (notes.lines.length === 0) return <p className="text-sm">Nothing was decided and nothing was left to do.</p>
  return (
    <div className="flex flex-col gap-4 text-sm">
      {KINDS.map(([kind, name]) => {
        const lines = notes.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.kind === kind)
        if (lines.length === 0) return null
        return (
          <section key={kind} aria-label={name}>
            <h3 className="font-semibold">{name}</h3>
            <ul className="mt-1.5 flex flex-col gap-2.5">
              {lines.map(({ l, i }) => {
                const words = (
                  <span className="min-w-0 break-words">
                    <Plain text={l.what} />
                    {kind === 'action' && <span className="block text-[13px] text-[color:var(--soft)]">Who: <Plain text={l.who ?? 'not said'} /> · by: <Plain text={l.by ?? 'not said'} /></span>}
                    <span className="block text-[13px] text-[color:var(--faint)]">&ldquo;<Plain text={l.words} />&rdquo;</span>
                    {l.doubt && <span className="block text-[13px] font-medium">Please check: <Plain text={l.doubt} /></span>}
                  </span>
                )
                return <li key={i}>{kind === 'action' && onTell ? <label className="flex cursor-pointer items-start gap-2.5"><input type="checkbox" className={css.box2} checked={ticked.includes(i)} onChange={(e) => tick(i, e.target.checked)} />{words}</label> : words}</li>
              })}
            </ul>
          </section>
        )
      })}
      {notes.changed.length > 0 && <details><summary className={cn(css.fold, '-ml-2')}>Changed or called off during the meeting</summary><ul className="flex flex-col gap-1.5 pt-1.5">{notes.changed.map((c, i) => <li key={i} className="break-words"><Plain text={c.what} /><span className="block text-[13px] text-[color:var(--soft)]"><Plain text={c.why} /></span></li>)}</ul></details>}
      {onTell && notes.lines.some((l) => l.kind === 'action') && <button type="button" className={cn(css.pill, 'self-start')} disabled={ticked.length === 0} onClick={() => { onTell(tasksOf(notes.lines.filter((_, i) => ticked.includes(i)))); setTicked([]) }}>Make these tasks</button>}
    </div>
  )
}

/** The notes of a meeting, one press away. They are loaded only when somebody opens them. */
export default function Meeting({ step, onTell }: { step: string; onTell?: (text: string) => void }) {
  const [notes, setNotes] = useState<MeetingNotes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = () => { if (!notes) api<{ meeting: MeetingNotes | null }>(`steps/${encodeURIComponent(step)}`).then((r) => (r.meeting ? setNotes(r.meeting) : setError('These notes can no longer be shown.')), (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }
  return (
    <details className={cn(css.block, 'my-2')} onToggle={open}>
      <summary className={css.blockTop}><span className="font-semibold">Notes of the meeting</span></summary>
      <div className="pt-2.5">{notes ? <Notes notes={notes} onTell={onTell} /> : !error && <p role="status" className="text-sm">Opening</p>}<Trouble words={error} /></div>
    </details>
  )
}
