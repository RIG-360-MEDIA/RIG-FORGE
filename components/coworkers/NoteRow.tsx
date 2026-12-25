'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { NoteVersion } from '@/lib/coworkers/notes'

import { api, type Note, type Sent } from './api'
import { Plain, Small, SOFT } from './bits'
import css from './coworkers.module.css'
import Forget from './Forget'
import { dayOf, noteFacts, spanOf } from './noteWords'

export type EditStart = { note: Note; changed: boolean }
interface NoteRowProps { note: Note; project: string | null; /** Name of the one coworker it is for. */ only: string | null; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean>; onEdit: (e: EditStart) => void }

/** One remembered thing. The rest of what is known about it opens on a press. */
export default function NoteRow({ note: n, project, only, busy, act, onEdit }: NoteRowProps) {
  const [more, setMore] = useState(false)
  const [forget, setForget] = useState(false)
  const [past, setPast] = useState<Array<Sent<NoteVersion>> | null>(null)
  const [last, setLast] = useState('')
  const [then, setThen] = useState<string | null>(null)
  const change = (body: Record<string, unknown>) => void act(() => api('notes/change', { id: n.id, ...body }))
  const answer = (yes: boolean) => void act(() => api('notes/answer', { id: n.id, yes, seen: n.text, before: n.before }))
  if (n.status === 'proposed') {
    return (
      <li className={cn(css.card, css.wide, 'my-2')}>
        <p className="pb-1 text-[13px] text-[color:var(--soft)]">{n.toShare ? `Only you see this. Share it with ${n.scope === 'firm' ? 'the company' : 'the project'}?` : n.writtenBy === 'learned' ? (n.mine ? 'Learned from a talk. Keep it?' : `Learned from a talk with ${n.by}, who shared it`) : n.writtenBy === 'person' ? `${n.by} suggests this` : 'A coworker suggests this'}{n.fromOutside && '. It had read text from a website, file or email, so check it'}</p>
        <h3 className="font-semibold"><Plain text={n.topic} /></h3>
        {n.before !== null && <p className="mt-1 text-sm text-[color:var(--soft)]">Now it says: <Plain text={n.before} /></p>}
        <p className="mt-1 whitespace-pre-wrap break-words">{n.before !== null && <span className="text-sm text-[color:var(--soft)]">New: </span>}<Plain text={n.text} /></p>
        {n.quote && <p className={`mt-1 ${SOFT}`}>You said: &quot;<Plain text={n.quote} />&quot;</p>}
        {n.canChange ? <span className="mt-3 flex gap-2"><button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => answer(true)}>Keep it</button><button type="button" className={css.pill} disabled={busy} onClick={() => answer(false)}>No, thanks</button></span>
          : <>
            <p className="mt-2 text-[13px] text-[color:var(--soft)]">{`${n.toShare ? 'Then ' : ''}${n.scope === 'firm' ? 'an admin decides.' : 'the project lead decides.'}`.replace(/^a|^t/, (l) => l.toUpperCase())}</p>
            {n.mine && <span className="mt-3 flex gap-2">{n.toShare && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => answer(true)}>Share it</button>}<button type="button" className={css.pill} disabled={busy} onClick={() => answer(false)}>{n.toShare ? 'No, thanks' : 'Take it back'}</button></span>}
          </>}
      </li>
    )
  }
  const showDay = async (day: string) => { if (!day) return setThen(null); const r = await api<{ version: Sent<NoteVersion> | null }>('notes/look', { id: n.id, what: 'day', day }).catch(() => null); setThen(r?.version?.text ?? 'Nothing is known for that day.') }
  const showPast = async () => { if (past) return setPast(null); const r = await api<{ versions: Array<Sent<NoteVersion>> }>('notes/look', { id: n.id, what: 'history' }).catch(() => null); setPast(r?.versions ?? []) }
  return (
    <li className="border-b border-[color:var(--line)] py-4">
      <h3 className="font-semibold"><Plain text={n.topic} /></h3>
      <p className="whitespace-pre-wrap break-words"><Plain text={n.text} /></p>
      {n.wrong >= 2 && <p className="mt-1 text-[13px] text-[color:var(--bad)]">You said twice that this is wrong, so no coworker gets it any more.</p>}
      {n.rests && <p className={`mt-1 ${SOFT}`}>Not used now: the app it came from is not connected.</p>}
      <p className="mt-1 text-[13px] text-[color:var(--faint)]">{[project, only && `Only for ${only}`, n.always && 'Given to every job', n.area === 'personal' && 'Stays out of letters to others', dayOf(n.changedAt)].filter(Boolean).join(' · ')} <button type="button" className={css.text} aria-expanded={more} aria-label={`${more ? 'Less' : 'More'} about ${n.topic}`} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button></p>
      {more && (
        <div className="mt-2 text-sm">
          <ul className="flex flex-col gap-0.5 text-[color:var(--soft)]">{noteFacts(n).map((f, i) => <li key={i} className="break-words"><Plain text={f} /></li>)}</ul>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            {n.canChange && <Small off={busy} onClick={() => onEdit({ note: n, changed: false })}>Correct it</Small>}
            {n.canChange && <Small off={busy} onClick={() => onEdit({ note: n, changed: true })}>It has changed</Small>}
            {n.canChange && n.canUndo && <Small off={busy} onClick={() => void act(() => api('notes/undo', { id: n.id }))}>Undo last change</Small>}
            {n.canChange && <Small off={busy} onClick={() => change({ do: 'always', on: !n.always })}>{n.always ? 'Only when it fits' : 'Give to every job'}</Small>}
            <Small off={busy} onClick={() => change({ do: n.wrong > 0 ? 'right' : 'wrong' })}>{n.wrong > 0 ? 'It is right after all' : 'This is wrong'}</Small>
            <Small onClick={() => void showPast()}>{past ? 'Hide what it was' : 'What it was before'}</Small>
          </p>
          {past && (past.length === 0 ? <p className={`mt-2 ${SOFT}`}>There is nothing older.</p> : <ol aria-label={`${n.topic} before`} className="mt-2 flex flex-col gap-1.5">{past.map((v) => <li key={v.id} className="break-words"><Plain text={v.text} /><span className={`block ${SOFT}`}>{v.state === 'corrected' ? 'Was a mistake' : spanOf(v.from, v.until)}</span></li>)}</ol>)}
          {past && past.length > 0 && <label className={`mt-2 flex flex-wrap items-center gap-2 ${SOFT}`}>What was true on<input type="date" className={css.chip} onChange={(e) => void showDay(e.target.value)} />{then && <span role="status" className="break-words text-[color:var(--ink)]"><Plain text={then} /></span>}</label>}
          {n.canChange && (
            <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); change({ do: 'end', ...(last ? { day: last } : {}) }) }}>
              <label className={css.label}>Last day it is true<input type="date" className={css.field} value={last} onChange={(e) => setLast(e.target.value)} /></label>
              <button type="submit" className={css.pill} disabled={busy}>{last ? 'Set this day' : 'It is over now'}</button>
            </form>
          )}
        </div>
      )}
      {n.canChange && !forget && <p className="mt-1 text-[13px]"><button type="button" className={css.text} disabled={busy} aria-label={`Forget ${n.topic}`} onClick={() => setForget(true)}>Forget</button></p>}
      {forget && <Forget note={n} busy={busy} onClose={() => setForget(false)} onForget={() => void act(() => api('notes/remove', { id: n.id }))} />}
    </li>
  )
}
