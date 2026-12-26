'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { AgainView } from '@/lib/coworkers/again'
import type { DateView, ReminderView } from '@/lib/coworkers/reminders'

import { api, type Sent } from './api'
import { LINE, Plain, SOFT, Small, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'
import ReminderForm from './ReminderForm'

interface Data { reminders: Array<Sent<ReminderView>>; looks: Array<Sent<AgainView>>; waiting: Array<{ id: string; person: string; subject: string; since?: string }> }
type Day = Sent<DateView>
const day = (d: Pick<Day, 'on' | 'time'>): string => `${new Date(`${d.on}T06:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${d.time}`
const STATE: Record<Day['state'], string> = { open: '', told: 'You were told', done: 'Done', dropped: 'Left out' }

/** `was` holds the day and the time it had. */
const wasDay = (was: string): string => { const [on = '', time = ''] = was.split(/[ T]/); return /^\d{4}-\d{2}-\d{2}$/.test(on) ? day({ on, time: time.slice(0, 5) }) : was }
const comesIn = (l: Sent<AgainView>): string => {
  const place = l.project ? ` in ${l.project}` : ''
  return l.on === 'new-file' ? `Goes on when a new file comes${place}` : l.on === 'question' ? `Goes on when a site asks or answers${place}` : l.on === 'proposal-reply' ? `Goes on when a proposal is answered${place}` : l.on === 'event' ? 'Goes on when something changes in your calendar' : l.on === 'drive-file' ? 'Goes on when a new file is in your Google Drive' : `Goes on when ${l.from ?? 'the answer'} ${l.from ? 'answers' : 'comes'}${l.about ? ` about ${l.about}` : ''}`
}

/** Dates Forge reminds of, and jobs a coworker looks at again. Nothing here sends anything. */
export default function Reminders({ onJob }: { onJob: (id: string) => void }) {
  const { data, busy, error, act } = useLoad<Data>('reminders')
  const [move, setMove] = useState<{ id: string; on: string; time: string } | null>(null)
  const [make, setMake] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const mark = (id: string, state: 'open' | 'done' | 'dropped') => void act(() => api('reminders', { what: 'mark', id, state }))
  const date = (d: Day) => (
    <li key={d.id} className="py-1.5 text-sm">
      <span className={cn(d.state === 'done' || d.state === 'dropped' ? 'text-[color:var(--soft)]' : 'font-medium')}>{day(d)}</span> · <Plain text={d.what} />{STATE[d.state] && <span className="text-[color:var(--soft)]"> · {STATE[d.state]}</span>}
      {(d.due || d.rings) && d.state === 'open' && <span className="block text-[13px] text-[color:var(--soft)]">{[d.due && 'It must be done by then', d.rings && `the bell rings ${when(d.rings)}`].filter(Boolean).join(', ')}</span>}
      {d.changed && <span className="block break-words text-[13px]">{d.state === 'done' ? 'Done' : d.state === 'dropped' ? 'Left out' : `Moved from ${wasDay(d.changed.was)}`}, because you said: “<Plain text={d.changed.quote} />” <Small off={busy} onClick={() => void act(() => api('reminders', { what: 'take-back', id: d.id }))}>Take back</Small></span>}
      {d.quote && !d.changed && <span className="block break-words text-[13px] text-[color:var(--soft)]">“<Plain text={d.quote} />”</span>}
      {move?.id === d.id ? (
        <form className="flex flex-wrap items-end gap-2 pt-1.5" onSubmit={(e) => { e.preventDefault(); void act(() => api('reminders', { what: 'move', id: d.id, on: move.on, time: move.time })).then((ok) => { if (ok) setMove(null) }) }}>
          <label className={css.label}>Day<input required type="date" className={css.field} value={move.on} onChange={(e) => setMove({ ...move, on: e.target.value })} /></label>
          <label className={css.label}>Time<input required type="time" className={css.field} value={move.time} onChange={(e) => setMove({ ...move, time: e.target.value.slice(0, 5) })} /></label>
          <button type="submit" className={css.pill} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setMove(null)}>Cancel</button>
        </form>
      ) : (
        <span className="flex flex-wrap gap-x-4 text-[13px]">
          {d.state === 'open' || d.state === 'told' ? <><Small off={busy} onClick={() => mark(d.id, 'done')}>Done</Small><Small off={busy} onClick={() => setMove({ id: d.id, on: d.on, time: d.time })}>Another day</Small><Small off={busy} onClick={() => mark(d.id, 'dropped')}>Leave out</Small></> : <Small off={busy} onClick={() => mark(d.id, 'open')}>Open again</Small>}
        </span>
      )}
    </li>
  )
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">You can also say to a coworker: “Remind me of the dates in this tender.” Nothing here sends anything. Add one to your calendar, and your phone rings too.</p>
      <Trouble words={error} />
      {make ? <ReminderForm busy={busy} onCancel={() => setMake(false)} onSave={(r) => void act(() => api('reminders', { what: 'make', ...r })).then((ok) => { if (ok) setMake(false) })} /> : <button type="button" className={cn(css.pill, css.solid, 'mt-5')} onClick={() => setMake(true)}>New reminder</button>}
      <ul className="mt-2 flex flex-col">
        {data?.reminders.map((r) => (
          <li key={r.id} className={LINE}>
            <h3 className="break-words font-semibold"><Plain text={r.title} /></h3>
            {r.waitFor && <p className={SOFT}>You wait for {r.waitFor.person}: {r.waitFor.subject}</p>}
            {r.fromOutside && <p className={SOFT}>The dates come from a file, website or email. Check them.</p>}
            <ul>{r.dates.map(date)}</ul>
            {r.draft && <details><summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>Text to send</summary><p className="whitespace-pre-wrap break-words py-2 text-sm"><Plain text={r.draft} /></p><button type="button" className={css.pill} onClick={() => void navigator.clipboard.writeText(r.draft!).then(() => setCopied(r.id), () => {})}>{copied === r.id ? 'Copied' : 'Copy'}</button></details>}
            <span className="flex flex-wrap gap-x-4 pt-1 text-[13px]">{r.next && <a className={css.text} href={`/api/coworkers/reminders/${encodeURIComponent(r.id)}/calendar`}>Add to my calendar</a>}{r.jobId && <Small onClick={() => onJob(r.jobId!)}>Where it comes from</Small>}<Small off={busy} sure="Remove this reminder with all its dates?" onClick={() => void act(() => api('reminders', { what: 'drop', id: r.id }))}>Remove</Small></span>
          </li>
        ))}
        {data?.looks.map((l) => (
          <li key={l.id} className={LINE}>
            <h3 className="break-words font-semibold">{l.goal}</h3>
            <p className="text-sm">{l.on ? <>{comesIn(l)}, at the latest {when(l.at)}: </> : <>A coworker looks again {when(l.at)}: </>}<Plain text={l.why} /></p>
            <span className="flex flex-wrap gap-x-4 text-[13px]"><Small onClick={() => onJob(l.jobId)}>Open the job</Small><Small off={busy} onClick={() => void act(() => api('reminders', { what: 'drop-look', id: l.id }))}>No need</Small></span>
          </li>
        ))}
      </ul>
      {data && data.reminders.length + data.looks.length === 0 && !make && <p className="mt-4 text-[color:var(--soft)]">No reminders yet.</p>}
    </>
  )
}
