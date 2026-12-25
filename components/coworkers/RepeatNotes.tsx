'use client'

import { useEffect, useState } from 'react'

import { api } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'

interface Notes { text: string; no: number }

/** What a repeating job keeps for its next run. The person may read and correct it. */
export default function RepeatNotes({ id }: { id: string }) {
  const [notes, setNotes] = useState<Notes | null>(null)
  const [text, setText] = useState('')
  const load = () => api<Notes>(`schedules/notes?id=${encodeURIComponent(id)}`).then((n) => { setNotes(n); setText(n.text) })
  const { busy, error, act } = useAct(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each repeating job
  useEffect(() => { void act(load) }, [id])
  return (
    <div className="mt-2 flex flex-col gap-2">
      {notes && <label className={css.label}>What it keeps in mind for the next run<textarea rows={5} maxLength={2000} className={css.field} value={text} placeholder="Nothing yet" onChange={(e) => setText(e.target.value)} /></label>}
      {notes && text !== notes.text && <span className="flex gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => void act(async () => { await api('schedules/notes', { id, text, seenNo: notes.no }); await load() })}>Save</button><button type="button" className={css.pill} onClick={() => setText(notes.text)}>Cancel</button></span>}
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error} <button type="button" className={css.text} onClick={() => void act(load)}>Load again</button></p>}
    </div>
  )
}
