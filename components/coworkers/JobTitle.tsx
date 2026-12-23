'use client'

import { Pencil } from 'lucide-react'
import { useState } from 'react'

import { api, type Job } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'

/** The short title on top of a talk. A press on it lets the person write their own. */
export default function JobTitle({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const { busy, error, act } = useAct(onChanged)
  // A title made from the first words ends with three dots. Nobody wants those in a title of their own.
  const now = job.title.replace(/…$/, '')
  const save = async () => {
    if (busy) return
    const title = (text ?? '').trim()
    if (title === '' || title === now) return setText(null)
    if (await act(() => api(`jobs/${encodeURIComponent(job.id)}/title`, { title }))) setText(null)
  }
  if (text === null) {
    return <button type="button" className={css.title} title="Change the title" onClick={() => setText(now)}><span className="truncate">{job.title}</span><span className="sr-only">Change the title</span><Pencil size={12} aria-hidden="true" className="shrink-0" /></button>
  }
  return (
    <form className="min-w-0" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <input autoFocus aria-label="Title of this job" aria-invalid={error !== null} title={error ?? undefined} maxLength={80} disabled={busy} className={css.titleBox} value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Escape') setText(null) }} />
      {error && <span role="alert" className="block text-[12px] font-normal text-[color:var(--bad)]">{error}</span>}
    </form>
  )
}
