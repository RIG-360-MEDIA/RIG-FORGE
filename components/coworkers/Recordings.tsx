import { useEffect, useRef } from 'react'

import { cn } from '@/components/ui/cn'
import type { Recording } from '@/lib/coworkers/recordings'

import { api, ApiError, sendBytes, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

export const SOUNDS = '.mp3,.m4a,.wav,.ogg,.oga,.opus,.webm,.flac,.aac'
export const MEETING = 'Make notes of this meeting'
const MOST = 60 * 1024 * 1024
export const isSound = (name: string): boolean => SOUNDS.split(',').some((end) => name.toLowerCase().endsWith(end))
/** "12 of 58 minutes written down". Before the length is known, nothing is guessed. */
export const howFar = (r: Pick<Recording, 'doneTo' | 'of'>): string => (r.of === 0 ? 'Waiting to be written down' : `${Math.floor(r.doneTo / 60)} of ${Math.max(1, Math.ceil(r.of / 60))} minutes written down`)

export async function sendRecording(f: File): Promise<void> {
  if (f.size > MOST) throw new ApiError('recording-too-big', 413)
  await sendBytes('voice/recordings', f, f.name)
}

/** Long recordings of the person: how far they are, and what to do with a finished one. */
export default function Recordings({ again, onUse }: { again: number; onUse: (file: { id: string; name: string }) => void }) {
  const { data, busy, error, load, act } = useLoad<{ recordings: Sent<Recording>[] }>('voice/recordings')
  const first = useRef(true)
  useEffect(() => { if (first.current) first.current = false; else void load().catch(() => {}) }, [again, load])
  const works = data?.recordings.some((r) => r.status === 'open') ?? false
  useEffect(() => { if (!works) return; const t = setInterval(() => { if (!document.hidden) void load().catch(() => {}) }, 5000); return () => clearInterval(t) }, [works, load])
  if (!data || data.recordings.length === 0) return null
  return (
    <section aria-label="Recordings" className={cn(css.block, 'mx-auto mb-3')}>
      <ul className="flex flex-col gap-3 text-sm">
        {data.recordings.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="min-w-0 flex-1"><span className="block truncate font-medium"><Plain text={r.name} /></span><span className={r.status === 'failed' ? 'text-[13px] text-[color:var(--bad)]' : SOFT}>{r.status === 'open' ? howFar(r) : r.status === 'done' ? 'Written down' : new ApiError(r.why ?? 'not-readable', 0).message}</span></span>
            {r.status === 'done' && r.fileId && <button type="button" className={cn(css.pill, css.solid)} onClick={() => onUse({ id: r.fileId!, name: r.name })}>Make notes</button>}
            <Small off={busy} label={`Remove ${r.name}`} sure={r.status === 'open' ? 'Stop writing this down and delete the recording?' : undefined} onClick={() => void act(() => api('voice/recordings/drop', { id: r.id }))}>Remove</Small>
          </li>
        ))}
      </ul>
      {works && <p className={cn(SOFT, 'pt-2')}>It is written down on our own machine. The recording is deleted afterwards.</p>}
      <Trouble words={error} />
    </section>
  )
}
