import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import css from './coworkers.module.css'
import { type NewReminder, reminderOf, type ReminderDay as One } from './parts'
import { dayFromNow } from './repeatDraft'


/** A reminder the person sets without a coworker. */
export default function ReminderForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (r: NewReminder) => void; onCancel: () => void }) {
  const [title, setTitle] = useState('')
  const [before, setBefore] = useState(0)
  const [due, setDue] = useState(false)
  const [dates, setDates] = useState<One[]>([{ key: 0, on: dayFromNow(1), time: '09:00', what: '' }])
  const change = (key: number, more: Partial<One>) => setDates(dates.map((d) => (d.key === key ? { ...d, ...more } : d)))
  return (
    <form aria-label="New reminder" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); onSave(reminderOf(title, dates, before, due)) }}>
      <label className={css.label}>Remind me of<input autoFocus required maxLength={200} className={css.field} value={title} placeholder="Hand in the school tender" onChange={(e) => setTitle(e.target.value)} /></label>
      {dates.map((d, i) => (
        <span key={d.key} className="grid gap-3 sm:grid-cols-2">
          <label className={css.label}>Day<input required type="date" className={css.field} value={d.on} onChange={(e) => change(d.key, { on: e.target.value })} /></label>
          <label className={css.label}>Time<input required type="time" className={css.field} value={d.time} onChange={(e) => change(d.key, { time: e.target.value.slice(0, 5) })} /></label>
          {dates.length > 1 && <label className={cn(css.label, 'sm:col-span-2')}>What is on this day?<input maxLength={300} className={css.field} value={d.what} onChange={(e) => change(d.key, { what: e.target.value })} /></label>}
          {i > 0 && <button type="button" className={cn(css.text, 'justify-self-start text-[13px]')} onClick={() => setDates(dates.filter((x) => x.key !== d.key))}>Take this day away</button>}
        </span>
      ))}
      <label className={css.label}>Also tell me before<select className={css.field} value={before} onChange={(e) => setBefore(Number(e.target.value))}><option value={0}>No</option><option value={1}>A day before</option><option value={3}>3 days before</option><option value={7}>A week before</option></select></label>
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={due} onChange={(e) => setDue(e.target.checked)} />It must be done by then: tell me some hours before</label>
      <span className="flex flex-wrap gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setDates([...dates, { key: Math.max(...dates.map((d) => d.key)) + 1, on: dates.at(-1)!.on, time: dates.at(-1)!.time, what: '' }])}>Another day</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}
