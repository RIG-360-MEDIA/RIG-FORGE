'use client'

import { Download, X } from 'lucide-react'

import css from './coworkers.module.css'

const KIND: Record<string, string> = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', png: 'Picture', jpg: 'Picture', csv: 'Table' }
export const sizeOf = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const typeOf = (name: string): string => name.split('.').at(-1)?.toLowerCase() ?? ''

function Inside({ name, size, note }: { name: string; size: number; note?: string }) {
  return (
    <>
      <span className={css.sheet} data-type={typeOf(name)} aria-hidden="true">{typeOf(name).slice(0, 4)}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium" title={name}>{name}</span>
        <span className="block text-xs text-[color:var(--soft)]">{note ?? `${KIND[typeOf(name)] ?? 'Text'} · ${sizeOf(size)}`}</span>
      </span>
    </>
  )
}

/** A file in the talk. A tap saves it to this device. */
export default function FileCard({ id, name, size, gone = false }: { id: string; name: string; size: number; gone?: boolean }) {
  if (gone) return <span className={css.file}><Inside name={name} size={size} note="Wiped after use" /></span>
  return (
    <a className={css.file} href={`/api/coworkers/files/${encodeURIComponent(id)}`} download={name} aria-label={`Download ${name}`}>
      <Inside name={name} size={size} />
      <Download size={16} aria-hidden="true" className="shrink-0 text-[color:var(--soft)]" />
    </a>
  )
}

/** A file waiting in the message box. */
export function Waiting({ name, size, note, onRemove }: { name: string; size: number; note?: string; onRemove: () => void }) {
  return (
    <span className={css.file}>
      <Inside name={name} size={size} note={note} />
      <button type="button" className={css.bare} aria-label={`Remove ${name}`} onClick={onRemove}><X size={15} aria-hidden="true" /></button>
    </span>
  )
}
