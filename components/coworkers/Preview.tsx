'use client'

import type { JobFile, Waiting } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'
import FileCard from './FileCard'
import { isPicture, usePicture } from './usePicture'

type Shown = Waiting['shows'][number]

function Picture({ file, onFile }: { file: JobFile; onFile: (f: JobFile) => void }) {
  const { src, bad, onBad } = usePicture(file.id, file.type)
  if (bad) return <FileCard file={file} onOpen={onFile} />
  return (
    <button type="button" className={css.peek} aria-label={`Open ${file.name}`} onClick={() => onFile(file)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private picture from memory; the image service must not see it */}
      {src ? <img src={src} alt="" className="max-h-44 max-w-full object-contain" onError={onBad} /> : <span role="status">Opening</span>}
      <span className="block truncate px-3 py-1.5 text-xs text-[color:var(--soft)]">{file.name}</span>
    </button>
  )
}

/** What a question is about, small: a picture, or a few lines of a file. A tap opens the whole file. */
export default function Preview({ shows, show, onFile }: { shows: readonly Shown[]; show: string; onFile: (f: JobFile) => void }) {
  const p = shows.find((s) => s.show === show)
  if (!p) return null
  if (isPicture(p.file.type)) return <Picture file={p.file} onFile={onFile} />
  if (!p.lines) return <span className="block"><FileCard file={p.file} onOpen={onFile} /></span>
  return (
    <button type="button" className={css.peek} aria-label={`Open ${p.file.name}`} onClick={() => onFile(p.file)}>
      <span className="block px-3 pb-1 pt-2.5 text-[13px] leading-relaxed">{p.lines.map((l, i) => <span key={i} className="flex gap-2.5"><span className="shrink-0 tabular-nums text-[color:var(--faint)]">{(p.from ?? 1) + i}</span><span className="min-w-0 break-words"><Plain text={l} /></span></span>)}</span>
      <span className="block truncate px-3 pb-2 text-xs text-[color:var(--soft)]">{p.file.name}</span>
    </button>
  )
}
