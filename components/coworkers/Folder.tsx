'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { FolderFile } from '@/lib/coworkers/folder'

import { api, sendBytes, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'

const TYPES = '.pdf,.docx,.xlsx,.pptx,.txt,.csv,.md,.json,.xml,.png,.jpg,.jpeg'
const mb = (n: number): string => (n < 100_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/** What the coworkers of this person keep from job to job. */
export default function Folder() {
  const { data, busy, error, act } = useLoad<{ files: Array<Sent<FolderFile & { project: string | null }>>; room: number }>('folder')
  const [asked, setAsked] = useState<string | null>(null)
  if (!data) return <Trouble words={error} />
  const used = data.files.reduce((n, f) => n + f.size, 0)
  const remove = (id: string) => void act(() => api('folder/remove', { id })).then(() => setAsked(null))
  return (
    <section aria-label="Your coworkers’ folder">
      <h3 className="font-medium">Your coworkers’ folder</h3>
      <p className={`mt-1 ${SOFT}`}>Files they keep from one job to the next. Only you and your coworkers see them.{used > 0 ? ` ${mb(used)} of ${mb(data.room)} used.` : ''}</p>
      {data.files.length === 0 && <p className="mt-3 text-sm text-[color:var(--soft)]">Empty. Add a file they will need again, or tell one: &ldquo;Keep this list for next time&rdquo;.</p>}
      <ul>
        {data.files.map((f) => (
          <li key={f.id} className={`${LINE} flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1`}>
            <span className="min-w-0 break-words">
              <a className={css.text} href={`/api/coworkers/folder/${encodeURIComponent(f.id)}`} download><Plain text={f.name} /></a>
              <span className={`block ${SOFT}`}>{mb(f.size)}, {f.by === 'person' ? 'added by you' : 'kept by a coworker'} {when(f.at)}{f.project && <>, project <Plain text={f.project} /></>}</span>
            </span>
            {asked === f.id
              ? <span className="flex gap-3"><Small off={busy} label={`Yes, remove ${f.name} for good`} onClick={() => remove(f.id)}>Remove for good</Small><Small off={busy} label={`Keep ${f.name}`} onClick={() => setAsked(null)}>Keep it</Small></span>
              : <Small off={busy} label={`Remove ${f.name}`} onClick={() => setAsked(f.id)}>Remove</Small>}
          </li>
        ))}
      </ul>
      <label className={cn(css.pill, 'mt-3 w-fit cursor-pointer')}>Add a file<input type="file" multiple accept={TYPES} disabled={busy} className="sr-only" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; void act(async () => { for (const f of list) await sendBytes(`folder?name=${encodeURIComponent(f.name)}`, f) }) }} /></label>
      <Trouble words={error} />
    </section>
  )
}
