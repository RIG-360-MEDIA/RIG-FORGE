'use client'

import { Eye, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { stepWords } from '@/lib/coworkers/step-words'

import { api, type ShownRow } from './api'
import css from './coworkers.module.css'
import { Plain } from './Knows'

/** What the person showed on their computer, to read and trim before any coworker sees it. */
export default function ShownList({ onMake }: { onMake: (s: ShownRow) => void }) {
  const [rows, setRows] = useState<ShownRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<{ shown: ShownRow[] }>('shown').then((d) => setRows(d.shown)), [])
  useEffect(() => {
    void load().catch(() => {})
    const timer = setInterval(() => { if (!document.hidden) void load().catch(() => {}) }, 5000)
    return () => clearInterval(timer)
  }, [load])
  const change = async (body: object) => {
    setError(null)
    await api('shown/change', body).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.'))
    await load().catch(() => {})
  }
  if (rows.length === 0) return <p className="mt-4 flex items-start gap-3 text-sm text-[color:var(--soft)]"><Eye size={18} aria-hidden="true" className="mt-0.5 shrink-0" />Or show them: open the Forge add-on in Chrome, or Forge Helper on Windows, and choose “Show how”.</p>
  return (
    <>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {rows.map((r) => (
        <article key={r.id} aria-label={`What you showed in ${r.place}`} className={cn(css.card, css.wide, 'mt-4')}>
          <p className="pb-1 text-[13px] text-[color:var(--soft)]">You showed this in <Plain text={r.place} />. Only you see it. Take out anything a coworker should not read.</p>
          <ol className="flex flex-col">
            {r.steps.map((s, i) => (
              <li key={`${i}-${s.what}`} className="flex items-center gap-2 border-b border-[color:var(--line)] py-1.5 text-sm last:border-0">
                <span className="w-6 shrink-0 text-right tabular-nums text-[color:var(--soft)]">{i + 1}</span>
                <span className="min-w-0 flex-1 break-words"><Plain text={stepWords(s)} /></span>
                {r.steps.length > 1 && <button type="button" className={cn(css.round, css.small)} aria-label={`Take out step ${i + 1}`} onClick={() => void change({ what: 'cut', id: r.id, keep: r.steps.map((_, n) => n).filter((n) => n !== i), seen: r.steps.length })}><X size={14} aria-hidden="true" /></button>}
              </li>
            ))}
          </ol>
          <span className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className={cn(css.pill, css.solid)} onClick={() => onMake(r)}>Make a skill</button>
            <button type="button" className={css.pill} onClick={() => void change({ what: 'remove', id: r.id })}>Delete</button>
            <span className="text-[13px] text-[color:var(--soft)]">Deleted by itself on {new Date(r.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}</span>
          </span>
        </article>
      ))}
    </>
  )
}
