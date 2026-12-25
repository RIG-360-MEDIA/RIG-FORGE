'use client'

import { api, type Job } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'

/** What a coworker noted down in this talk, right where it happened, with the way to take it back. */
export default function Learned({ jobId, note, onChanged }: { jobId: string; note: Job['learned'][number]; onChanged: () => void }) {
  const { busy, error, act } = useAct(onChanged)
  const words = note.proposed ? 'Would like to remember' : note.kind === 'skill' ? 'Learned a skill' : 'Will remember'
  return (
    <div className="pl-[15px] text-[13px] text-[color:var(--soft)]">
      <p className="break-words">{words}: <span className="text-[color:var(--ink)]"><Plain text={note.topic} /></span>{note.kind === 'fact' && <> · <Plain text={note.text.length > 160 ? `${note.text.slice(0, 160)}…` : note.text} /></>} <button type="button" className={css.text} disabled={busy} aria-label={`Undo: ${note.topic}`} onClick={() => void act(() => api(`jobs/${encodeURIComponent(jobId)}/forget`, { note: note.id }))}>{note.proposed ? 'No' : 'Undo'}</button></p>
      {error && <p role="alert" className="text-[color:var(--bad)]">{error}</p>}
    </div>
  )
}
