import { Download } from 'lucide-react'

import { cn } from '@/components/ui/cn'

import { api, sendBytes } from './api'
import { Plain, Small, SOFT, Trouble, useLoad } from './bits'
import Changed from './Changed'
import css from './coworkers.module.css'
import { countWords, day, type OneSkill, type ShelfRow } from './skillWords'

const MOST_FILES = 5

/** The past of one skill, the files that stay with it, and whether it is still offered. */
export default function SkillMore({ row, mayChange, onChanged }: { row: ShelfRow; mayChange: boolean; onChanged: () => void }) {
  const { data, busy, error, act } = useLoad<OneSkill>(`shelf?skill=${encodeURIComponent(row.skillId)}`)
  const change = (body: Record<string, unknown>) => void act(() => api('shelf', { id: row.skillId, ...body })).then(onChanged)
  const add = (f: File | undefined) => { if (f) void act(() => sendBytes(`shelf/file?skill=${encodeURIComponent(row.skillId)}&name=${encodeURIComponent(f.name)}`, f)) }
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className={SOFT}>Opening</p>
  return (
    <div className="mt-2 flex flex-col gap-4 text-sm">
      <p className="whitespace-pre-wrap break-words text-[color:var(--soft)]"><Plain text={data.steps} /></p>
      {(mayChange || data.files.length > 0) && (
        <section aria-label={`Files of ${row.name}`}>
          <h4 className="font-medium">Files that go with it</h4>
          {data.files.map((f) => <p key={f.id} className="flex items-center gap-3 py-1"><a className="inline-flex min-w-0 items-center gap-1.5 underline underline-offset-2" href={`/api/coworkers/shelf/file/${encodeURIComponent(f.id)}?skill=${encodeURIComponent(row.skillId)}`} download={f.name}><Download size={14} aria-hidden="true" className="shrink-0" /><span className="truncate"><Plain text={f.name} /></span></a>{mayChange && <Small off={busy} label={`Take away ${f.name}`} onClick={() => change({ what: 'drop-file', fileId: f.id })}>Take away</Small>}</p>)}
          {mayChange && data.files.length < MOST_FILES && <label className={cn(css.pill, 'mt-1.5 cursor-pointer')}>Add a file<input type="file" className="sr-only" disabled={busy} onChange={(e) => { add(e.target.files?.[0]); e.target.value = '' }} /></label>}
        </section>
      )}
      {data.versions && data.versions.length > 1 && (
        <section aria-label={`Earlier versions of ${row.name}`}>
          <h4 className="font-medium">Versions</h4>
          <ol className="flex flex-col">
            {data.versions.map((v) => (
              <li key={v.no} className="border-b border-[color:var(--line)] py-2.5">
                <p>{v.inUse ? 'Now' : `Version ${v.no}`} · {day(v.at)} · <Plain text={v.by} />{v.counts.used > 0 && ` · ${countWords(v.counts)}`}</p>
                {v.why && <p className="break-words text-[color:var(--soft)]"><Plain text={v.why} /></p>}
                {v.changed.length > 0 && <details className={css.fold}><summary>What it changed</summary><Changed lines={v.changed} /></details>}
                {!v.inUse && mayChange && <Small off={busy} label={`Put version ${v.no} back`} onClick={() => change({ what: 'back', no: v.no })}>Put this one back</Small>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {mayChange && (
        <span className="flex flex-wrap gap-x-4 text-[13px]">
          {row.from === 'me' && <Small off={busy} onClick={() => change({ what: 'pin', pinned: !row.pinned })}>{row.pinned ? 'No longer keep it' : 'Keep this one'}</Small>}
          <Small off={busy} label={`${row.state === 'off' ? 'Take back' : 'Put away'} ${row.name}`} onClick={() => change({ what: 'state', state: row.state === 'off' ? 'in-use' : 'off' })}>{row.state === 'off' ? 'Take it back' : 'Put away'}</Small>
          {row.from === 'me' && <a className={css.text} href={`/api/coworkers/shelf/pack?skill=${encodeURIComponent(row.skillId)}`} download="skills.zip">Save as a file</a>}
        </span>
      )}
      <Trouble words={error} />
    </div>
  )
}
