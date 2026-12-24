'use client'

import { cn } from '@/components/ui/cn'
import type { ScheduleFile } from '@/lib/coworkers/schedule-files'

import { api, sendBytes, sendFile, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useAct, useLoad } from './bits'
import css from './coworkers.module.css'

const TYPES = '.pdf,.docx,.xlsx,.pptx,.txt,.csv,.md,.json,.xml,.png,.jpg,.jpeg'
export const MOST_FILES = 5
const NOTE = 'Each run gets its own copy, so a change counts from the next run on. Five files at most.'

function Add({ busy, onFiles }: { busy: boolean; onFiles: (list: File[]) => void }) {
  return <label className={cn(css.pill, 'mt-2 w-fit cursor-pointer')}>Add a file<input type="file" multiple accept={TYPES} disabled={busy} className="sr-only" onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = '' }} /></label>
}

/** While a repeating job is being made: the files wait and go along when it is saved. */
export function NewFiles({ files, onChange }: { files: ReadonlyArray<{ id: string; name: string }>; onChange: (f: Array<{ id: string; name: string }>) => void }) {
  const { busy, error, act } = useAct(() => {})
  const add = (list: File[]) => void act(async () => { let all = [...files]; for (const f of list.slice(0, MOST_FILES - files.length)) { all = [...all, await sendFile(f)]; onChange(all) } })
  return (
    <div className="text-sm">
      <p>Files for every run</p><p className={SOFT}>{NOTE}</p>
      {files.map((f) => <p key={f.id} className="mt-1 break-words"><Plain text={f.name} /> <Small label={`Remove ${f.name}`} onClick={() => onChange(files.filter((x) => x.id !== f.id))}>Remove</Small></p>)}
      {files.length < MOST_FILES && <Add busy={busy} onFiles={add} />}
      <Trouble words={error} />
    </div>
  )
}

/** The files of one that is there. */
export default function RepeatFiles({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data, busy, error, act } = useLoad<{ files: Array<Sent<ScheduleFile>> }>(`schedules/files?id=${encodeURIComponent(id)}`)
  const change = (fn: () => Promise<unknown>) => void act(fn).then((ok) => { if (ok) onChanged() })
  return (
    <div className="mt-2 text-sm">
      <p className={SOFT}>{NOTE}</p>
      <ul>{(data?.files ?? []).map((f) => <li key={f.id} className="mt-1 flex flex-wrap gap-x-4 break-words"><a className={css.text} href={`/api/coworkers/schedules/files/${encodeURIComponent(f.id)}`} download><Plain text={f.name} /></a><Small off={busy} label={`Remove ${f.name}`} onClick={() => change(() => api('schedules/files/remove', { id, file: f.id }))}>Remove</Small></li>)}</ul>
      {data && data.files.length < MOST_FILES && <Add busy={busy} onFiles={(list) => change(async () => { for (const f of list) await sendBytes(`schedules/files?id=${encodeURIComponent(id)}&name=${encodeURIComponent(f.name)}`, f) })} />}
      <Trouble words={error} />
    </div>
  )
}
