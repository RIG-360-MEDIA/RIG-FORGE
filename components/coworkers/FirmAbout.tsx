'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { FirmAnswer } from '@/lib/coworkers/memory-firm'

import { api } from './api'
import { Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

/** Seven questions about the company. An admin's answer counts from the next job on; anybody else suggests. */
export default function FirmAbout({ onChanged }: { onChanged: () => void }) {
  const { data, busy, error, act } = useLoad<{ fields: FirmAnswer[]; canChange: boolean }>('notes/firm')
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  if (!data) return <Trouble words={error} />
  const done = async (fn: () => Promise<unknown>) => { if (await act(fn)) { setEdit(null); onChanged() } }
  return (
    <div className="mt-2">
      <ul>
        {data.fields.map((f) => (
          <li key={f.id} className="border-b border-[color:var(--line)] py-3 text-sm">
            <p className="font-medium" id={`ask-${f.id}`}>{f.ask}</p>
            {edit?.id === f.id ? (
              <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void done(() => api('notes/firm', edit)) }}>
                <textarea autoFocus rows={2} aria-labelledby={`ask-${f.id}`} maxLength={f.letters} placeholder={f.hint} className={css.field} value={edit.text} onChange={(e) => setEdit({ id: f.id, text: e.target.value })} />
                <span className="flex flex-wrap items-center gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || (!data.canChange && edit.text.trim() === '')}>{data.canChange ? 'Save' : 'Suggest it'}</button><button type="button" className={css.pill} onClick={() => setEdit(null)}>Cancel</button><span className={SOFT}>{f.letters - edit.text.length} letters left</span></span>
              </form>
            ) : (
              <p className="mt-0.5 break-words">{f.text ? <Plain text={f.text} /> : <span className="text-[color:var(--faint)]">No answer yet</span>} <Small label={`${f.text ? 'Change' : 'Answer'}: ${f.ask}`} onClick={() => setEdit({ id: f.id, text: f.text })}>{f.text ? 'Change' : 'Answer'}</Small></p>
            )}
            {f.waiting && (
              <div className="mt-2">
                <p className={SOFT}>Suggested: <span className="text-[color:var(--ink)]"><Plain text={f.waiting.text} /></span></p>
                {data.canChange ? <span className="flex gap-4 text-[13px]"><Small off={busy} onClick={() => void done(() => api('notes/answer', { id: f.waiting!.id, yes: true, seen: f.waiting!.text, before: f.text || null }))}>Use it</Small><Small off={busy} onClick={() => void done(() => api('notes/answer', { id: f.waiting!.id, yes: false, seen: f.waiting!.text }))}>No, thanks</Small></span> : <p className={SOFT}>An admin decides.</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
      <Trouble words={error} />
    </div>
  )
}
