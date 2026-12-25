'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Reminder } from '@/lib/coworkers/memory-when'

import { api, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'
import { dayOf } from './noteWords'

const EMPTY = { phrases: '', say: '', until: '', times: '' }
/** "When this comes up, say that." It only adds a line to a job and allows nothing. */
export default function WhenSaid() {
  const { data, busy, error, act } = useLoad<{ reminders: Array<Sent<Reminder>> }>('notes/when')
  const [form, setForm] = useState<typeof EMPTY | null>(null)
  const send = (body: Record<string, unknown>) => act(() => api('notes/when', body))
  const save = async () => { if (form && (await send({ do: 'add', phrases: form.phrases.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 5), say: form.say, until: form.until || null, times: form.times ? Number(form.times) : null }))) setForm(null) }
  return (
    <div className="mt-2">
      <p className={SOFT}>When you or a file mentions something, coworkers are told your line. It allows nothing by itself.</p>
      <ul>
        {(data?.reminders ?? []).map((r) => (
          <li key={r.id} className={cn(LINE, 'text-sm')}>
            {r.status === 'proposed' && <p className={SOFT}>A coworker suggests this{r.fromOutside && '. It had read text from outside, so check it'}</p>}
            <p className="break-words">When <span className="font-medium"><Plain text={r.phrases.join(' or ')} /></span> comes up: <Plain text={r.say} /></p>
            <p className={SOFT}>{[r.status === 'paused' && 'Paused', r.until && `until ${dayOf(r.until)}`, r.left !== null && `${r.left} more ${r.left === 1 ? 'time' : 'times'}`, r.told > 0 && `said ${r.told === 1 ? 'once' : `${r.told} times`}`].filter(Boolean).join(' · ')}</p>
            <span className="flex gap-4 text-[13px]">
              {r.status === 'proposed' ? <><Small off={busy} onClick={() => void send({ do: 'answer', id: r.id, yes: true, seen: r.say })}>Keep it</Small><Small off={busy} onClick={() => void send({ do: 'answer', id: r.id, yes: false, seen: r.say })}>No, thanks</Small></>
                : <><Small off={busy} onClick={() => void send({ do: 'pause', id: r.id, paused: r.status === 'on' })}>{r.status === 'on' ? 'Pause' : 'Go on'}</Small><Small off={busy} label={`Remove the line for ${r.phrases[0] ?? ''}`} onClick={() => void send({ do: 'remove', id: r.id })}>Remove</Small></>}
            </span>
          </li>
        ))}
      </ul>
      {form ? (
        <form className={cn(css.card, css.wide, 'mt-3 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save() }}>
          <label className={css.label}>When this comes up<input required maxLength={400} className={css.field} placeholder="lift, elevator" value={form.phrases} onChange={(e) => setForm({ ...form, phrases: e.target.value })} /></label>
          <label className={css.label}>Say this<textarea required rows={2} maxLength={1000} className={css.field} placeholder="Ask for the new price list first" value={form.say} onChange={(e) => setForm({ ...form, say: e.target.value })} /></label>
          <span className="flex flex-wrap gap-3"><label className={css.label}>Until (optional)<input type="date" className={css.field} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label><label className={css.label}>How many times (optional)<input type="number" min={1} max={100} className={css.field} value={form.times} onChange={(e) => setForm({ ...form, times: e.target.value })} /></label></span>
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setForm(null)}>Cancel</button></span>
        </form>
      ) : <button type="button" className={cn(css.pill, 'mt-3')} onClick={() => setForm(EMPTY)}>Add a line</button>}
      <Trouble words={error} />
    </div>
  )
}
