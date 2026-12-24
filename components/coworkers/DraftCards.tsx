'use client'

import { cn } from '@/components/ui/cn'
import type { HabitAsk } from '@/lib/coworkers/memory-habit'
import type { DraftCount } from '@/lib/coworkers/memory-trust'

import { api, type Sent } from './api'
import { Plain, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

/** A change the person made to drafts twice. What would be remembered stands there word for word. */
export function HabitCard({ habit: h, busy, act }: { habit: Sent<HabitAsk>; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const say = (how: 'yes' | 'no' | 'project') => void act(() => api('notes/habits', { id: h.id, how }))
  return (
    <article className={cn(css.card, 'mt-3 text-sm')}>
      <p className="font-medium"><Plain text={h.question} /></p>
      <p className={`mt-1 ${SOFT}`}>This would be remembered: <Plain text={h.rule} /></p>
      <span className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => say('yes')}>Yes, always</button>
        {h.project && <button type="button" className={css.pill} disabled={busy} onClick={() => say('project')}>Only for {h.project.name}</button>}
        <button type="button" className={css.pill} disabled={busy} onClick={() => say('no')}>No</button>
      </span>
    </article>
  )
}

function Counts({ name, rows, nameOf }: { name: string; rows: readonly DraftCount[]; nameOf: (id: string) => string }) {
  if (rows.length === 0) return null
  return (
    <div className="mt-3 overflow-x-auto">
      <table className={css.table}>
        <caption className={`pb-1 text-left ${SOFT}`}>{name}</caption>
        <tbody>{rows.map((r) => <tr key={`${r.coworkerId}-${r.place}`}><th scope="row">{nameOf(r.coworkerId)}, {r.place}</th><td>{r.drafts} written</td><td>{r.good === null ? 'Too few to say' : `${r.good} of 100 went out almost as written`}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

/** A number to look at. It changes no right. */
export default function Drafts({ nameOf }: { nameOf: (id: string) => string }) {
  const { data, busy, error, act } = useLoad<{ habits: Array<Sent<HabitAsk>>; mine: DraftCount[]; firm: DraftCount[] | null }>('notes/habits')
  if (!data) return <Trouble words={error} />
  return (
    <>
      {data.habits.map((h) => <HabitCard key={h.id} habit={h} busy={busy} act={act} />)}
      {data.mine.length === 0 && !data.firm?.length && <p className={`mt-2 ${SOFT}`}>Nothing was written for you to send yet.</p>}
      <Counts name="Yours, the last half year" rows={data.mine} nameOf={nameOf} />
      <Counts name="The whole company, the last half year" rows={data.firm ?? []} nameOf={nameOf} />
      <Trouble words={error} />
    </>
  )
}
