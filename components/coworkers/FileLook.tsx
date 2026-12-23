'use client'

import { Download, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { FileLook as Look } from '@/lib/coworkers/file-view'

import { api, ApiError, type JobFile, type Sent } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'
import { linkTo, sizeOf } from './FileCard'

const AGAIN_MS = 800
const TRIES = 75
const PICTURE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg' }

/** Asks until the worker has taken the words out of the file, for about a minute. */
function useLook(id: string): { look: Sent<Look> | null; error: string | null } {
  const [look, setLook] = useState<Sent<Look> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let over = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async (left: number) => {
      try {
        const l = await api<Sent<Look>>(`files/${encodeURIComponent(id)}/view`)
        if (over) return
        if (l.ready) setLook(l)
        else if (left > 0) timer = setTimeout(() => void ask(left - 1), AGAIN_MS)
        else setError('This takes longer than usual. Download it, or try again later.')
      } catch (e) {
        if (!over) setError(e instanceof ApiError ? e.message : 'Something went wrong.')
      }
    }
    void ask(TRIES)
    return () => { over = true; clearTimeout(timer) }
  }, [id])
  return { look, error }
}

/** The bytes come as a download, so the page gives the picture its own short-lived address. Nothing in it can run. */
function Picture({ look }: { look: Sent<Look> }) {
  const [src, setSrc] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    let made: string | null = null
    let over = false
    void fetch(linkTo(look.id), { credentials: 'include' }).then(async (r) => {
      if (!r.ok) throw new Error('no file')
      const blob = new Blob([await r.arrayBuffer()], { type: PICTURE[look.type] })
      if (over) return
      made = URL.createObjectURL(blob)
      setSrc(made)
    }).catch(() => setBad(true))
    return () => { over = true; if (made) URL.revokeObjectURL(made) }
  }, [look.id, look.type])
  if (bad) return <p role="alert">This picture could not be shown.</p>
  // eslint-disable-next-line @next/next/no-img-element -- a private picture from memory; the image service must not see it
  return src ? <img src={src} alt={look.name} className="mx-auto max-h-[70dvh] max-w-full rounded-xl object-contain" onError={() => setBad(true)} /> : <p role="status">Opening</p>
}

function Table({ sheets }: { sheets: NonNullable<Look['sheets']> }) {
  const [at, setAt] = useState(0)
  const sheet = sheets[at]
  const wide = Math.max(0, ...(sheet?.rows.map((r) => r.length) ?? []))
  return (
    <>
      {sheets.length > 1 && <div role="group" aria-label="Sheets" className="mb-3 flex flex-wrap gap-1.5">{sheets.map((s, i) => <button key={i} type="button" className={css.chip} aria-pressed={i === at} onClick={() => setAt(i)}><Plain text={s.name} /></button>)}</div>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={sheet?.name || 'Table'}>
        <table className={css.table}><tbody>{sheet?.rows.map((r, y) => <tr key={y}>{Array.from({ length: wide }, (_, x) => <td key={x}><Plain text={r[x] ?? ''} /></td>)}</tr>)}</tbody></table>
      </div>
      {sheet?.more && <p className="mt-3 text-[13px] text-[color:var(--soft)]">Only the first part is shown. Download it to see all.</p>}
    </>
  )
}

function Inside({ look }: { look: Sent<Look> }) {
  if (PICTURE[look.type]) return <Picture look={look} />
  if (look.sheets) return <Table sheets={look.sheets} />
  if (look.text) {
    return (
      <>
        {look.type !== 'txt' && look.type !== 'md' && <p className="mb-3 text-[13px] text-[color:var(--soft)]">These are its words. Download it to see how it looks.</p>}
        <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed"><Plain text={look.text} /></div>
        {look.more && <p className="mt-3 text-[13px] text-[color:var(--soft)]">Only the first part is shown. Download it to see all.</p>}
      </>
    )
  }
  return <p className="text-[color:var(--soft)]">{look.why ?? 'There are no words in this file.'} Download it to see it.</p>
}

/** A file, looked at inside the page: before it is saved or sent, and without a program on this PC. */
export default function FileLook({ file, onClose }: { file: JobFile; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const { look, error } = useLook(file.id)
  useEffect(() => { box.current?.showModal() }, [])
  return (
    <dialog ref={box} aria-label={file.name} className={css.look} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current?.close() }}>
      <div className={css.lookIn}>
        <header className="flex items-center gap-3 border-b border-[color:var(--line)] px-5 py-3.5">
          <span className="min-w-0 flex-1"><strong className="block truncate font-semibold"><Plain text={file.name} /></strong><span className="text-xs text-[color:var(--soft)]">{sizeOf(file.size)}</span></span>
          <a className={css.round} href={linkTo(file.id)} download={file.name} aria-label={`Download ${file.name}`}><Download size={17} aria-hidden="true" /></a>
          <button type="button" className={css.round} aria-label="Close" onClick={() => box.current?.close()}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {error ? <p role="alert" className="text-[color:var(--bad)]">{error}</p> : look ? <Inside look={look} /> : <p role="status" className="text-[color:var(--soft)]">Opening. This can take a moment.</p>}
          {(look?.notes.length ?? 0) > 0 && <ul className="mt-4 text-[13px] text-[color:var(--soft)]">{look!.notes.map((n) => <li key={n}><Plain text={n} /></li>)}</ul>}
        </div>
      </div>
    </dialog>
  )
}
