'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, sendFile } from './api'
import { SOFT, Trouble, useAct } from './bits'
import css from './coworkers.module.css'

const MOST = 10
/** Older letters are read once, and each lesson from them waits for a yes. */
export default function Lessons({ firm, onJob }: { firm: boolean; onJob: (id: string) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const { busy, error, act } = useAct(() => {})
  const start = () => act(async () => {
    const ids: string[] = []
    for (const f of files) ids.push((await sendFile(f)).id)
    onJob((await api<{ id: string }>('notes/lessons', { do: 'start', forTheFirm: firm, files: ids })).id)
  })
  return (
    <form className="mt-2 flex flex-col gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); void start() }}>
      <p className={SOFT}>Choose up to {MOST} older letters or offers. A coworker reads them and suggests how {firm ? 'your company writes' : 'you write'}. Nothing is kept without your yes.</p>
      <label className={css.label}>Files<input type="file" multiple accept=".pdf,.docx,.txt,.md" className="text-sm" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, MOST))} /></label>
      <button type="submit" className={cn(css.pill, 'self-start')} disabled={busy || files.length === 0}>{busy ? 'Sending the files' : 'Learn from them'}</button>
      <Trouble words={error} />
    </form>
  )
}
