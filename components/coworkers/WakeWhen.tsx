'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api } from './api'
import { SOFT, Trouble, useAct, when } from './bits'
import css from './coworkers.module.css'
import { OutsideToo } from './FolderPick'

type On = 'new-file' | 'question' | 'proposal-reply' | 'mail' | 'event' | 'drive-file'
const ON: Array<[On, string]> = [['mail', 'An answer by email'], ['new-file', 'A new file in a project'], ['question', 'A question or answer from a site'], ['proposal-reply', 'An answer to a proposal'], ['event', 'A new, moved or cancelled event in my calendar'], ['drive-file', 'A new file in my Google Drive']]
/** Only these belong to a project. */
const IN_PROJECT: readonly On[] = ['new-file', 'question', 'proposal-reply']
interface Draft { on: On; projectId: string; name: string; address: string; about: string; day: string; then: string; outsideToo: boolean }

/** The talk rests until something comes in, and then goes on with what the person wants done with it. */
export default function WakeWhen({ jobId, projects, isAdmin, onClose }: { jobId: string; projects: Array<{ id: string; name: string }>; isAdmin: boolean; onClose: () => void }) {
  const [d, setD] = useState<Draft>({ on: 'mail', projectId: '', name: '', address: '', about: '', day: '', then: '', outsideToo: false })
  const [until, setUntil] = useState<string | null>(null)
  const { busy, error, act } = useAct(() => {})
  const save = () => void act(async () => {
    const r = await api<{ until: string }>(`jobs/${encodeURIComponent(jobId)}/wake`, { on: d.on, projectId: IN_PROJECT.includes(d.on) ? d.projectId || null : null, mail: d.on === 'mail' ? { name: d.name, address: d.address, about: d.about } : null, until: d.day ? `${d.day} 18:00` : null, then: d.then, ...(d.on === 'event' ? { outsideToo: d.outsideToo } : {}) })
    setUntil(r.until)
  })
  if (until) return <p role="status" className={cn(css.warn, 'mb-2')}>It goes on by itself when that comes. If nothing comes until {when(until)}, it tells you.<button type="button" className={css.pill} onClick={onClose}>Good</button></p>
  return (
    <form aria-label="Go on when something comes" className={cn(css.card, css.come, 'mb-3 flex max-w-none flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); save() }}>
      <h2 className="font-semibold">Go on when something comes</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={css.label}>What must come<select className={css.field} value={d.on} onChange={(e) => setD({ ...d, on: e.target.value as On })}>{ON.filter(([id]) => id !== 'proposal-reply' || isAdmin).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        {IN_PROJECT.includes(d.on) && <label className={css.label}>Project<select className={css.field} value={d.projectId} onChange={(e) => setD({ ...d, projectId: e.target.value })}><option value="">Any of mine</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {d.on === 'mail' && <label className={css.label}>From whom<input required minLength={2} maxLength={100} className={css.field} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>}
        {d.on === 'mail' && <label className={css.label}>Their email address<input required type="email" maxLength={254} className={css.field} value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} /></label>}
        {d.on === 'mail' && <label className={css.label}>About what<input required maxLength={200} className={css.field} value={d.about} onChange={(e) => setD({ ...d, about: e.target.value })} /></label>}
        <label className={css.label}>Wait until (two weeks if empty)<input type="date" className={css.field} value={d.day} onChange={(e) => setD({ ...d, day: e.target.value })} /></label>
      </div>
      {d.on === 'event' && <OutsideToo on={d.outsideToo} onTurn={(outsideToo) => setD({ ...d, outsideToo })} />}
      <label className={css.label}>What shall it do then?<textarea required minLength={3} maxLength={2000} rows={2} className={css.field} placeholder="Compare it with our list and tell me what is new" value={d.then} onChange={(e) => setD({ ...d, then: e.target.value })} /></label>
      <p className={SOFT}>You find it under Repeating, Reminders, and can call it off there.</p>
      <Trouble words={error} />
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={onClose}>Cancel</button></span>
    </form>
  )
}
