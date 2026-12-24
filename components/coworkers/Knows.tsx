'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { visible } from '@/lib/coworkers/visible'

import { api, type Choices, type Note } from './api'
import Books from './Books'
import css from './coworkers.module.css'

type Scope = Note['scope']
const TABS: Array<[Scope, string, string]> = [
  ['me', 'About me', 'Only you can see this. Coworkers use it in your jobs.'],
  ['project', 'Projects', 'Everyone on a project can see its notes. They stay inside that project.'],
  ['firm', 'Company', 'How your company works. All coworkers use it; admins decide what goes in.'],
]
interface Data { notes: Note[]; memoryOn: boolean; isAdmin: boolean }
const day = (d: string): string => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** Hidden characters show as marks, so nothing is accepted unseen. */
export const Plain = ({ text }: { text: string }) => <>{visible(text).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>

/** Everything coworkers remember or know that this person may see, with the way to change or delete it. */
export default function Knows({ projects, models, start, first }: { projects: Array<{ id: string; name: string }>; models: Choices['models']; /** Opened by the bell. */ start?: string; first?: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<Scope>('me')
  const [books, setBooks] = useState(start === 'books')
  const [edit, setEdit] = useState<{ topic: string; text: string; projectId: string; old: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api<Data>('notes').then(setData), [])
  useEffect(() => { load().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }, [load])
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    let ok = true
    await fn().catch((e: unknown) => { ok = false; setError(e instanceof Error ? e.message : 'Something went wrong.') })
    await load().catch(() => {})
    setBusy(false)
    return ok
  }
  const list = data?.notes.filter((n) => n.scope === tab) ?? []
  const about = TABS.find(([id]) => id === tab)!
  const nameOf = (id: string | null): string => projects.find((p) => p.id === id)?.name ?? 'A project'
  const mayAdd = tab === 'me' || (tab === 'firm' ? data?.isAdmin : projects.length > 0)
  const save = async () => {
    if (!edit) return
    if (await act(() => api('notes', { scope: tab, projectId: tab === 'project' ? edit.projectId : null, topic: edit.topic, text: edit.text }))) setEdit(null)
  }
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">What they know</h2>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Whose notes">
        {TABS.map(([id, name]) => {
          const asks = data?.notes.filter((n) => n.scope === id && n.status === 'proposed').length ?? 0
          return <button key={id} type="button" aria-pressed={!books && tab === id} className={cn(css.pill, !books && tab === id && css.solid)} onClick={() => { setBooks(false); setTab(id); setEdit(null); setError(null) }}>{name}{asks > 0 && <span aria-label={`${asks} to check`}>{asks}</span>}</button>
        })}
        <button type="button" aria-pressed={books} className={cn(css.pill, books && css.solid)} onClick={() => setBooks(true)}>Documents</button>
      </div>
      {books ? <Books models={models} isAdmin={data?.isAdmin ?? false} first={first} /> : <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">{about[2]}</p>
      {tab === 'me' && data && (
        <label className="mt-3 flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={data.memoryOn} disabled={busy} onChange={(e) => void act(() => api('notes/memory', { on: e.target.checked }))} />Let coworkers remember things about me</label>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {mayAdd && !edit && <button type="button" className={cn(css.pill, 'mt-5')} onClick={() => setEdit({ topic: '', text: '', projectId: projects[0]?.id ?? '', old: null })}>Add a note</button>}
      {edit && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save() }}>
          {tab === 'project' && edit.old === null && <label className={css.label}>Project<select className={css.field} value={edit.projectId} onChange={(e) => setEdit({ ...edit, projectId: e.target.value })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          <label className={css.label}>Name<input autoFocus={edit.old === null} required readOnly={edit.old !== null} maxLength={120} className={css.field} value={edit.topic} placeholder="Letters" onChange={(e) => setEdit({ ...edit, topic: e.target.value })} /></label>
          <label className={css.label}>Note<textarea autoFocus={edit.old !== null} required maxLength={4000} rows={4} className={css.field} value={edit.text} placeholder="Sign my letters as Ar. A. Sharma" onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></label>
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setEdit(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-4 flex flex-col">
        {list.map((n) => (
          <li key={n.id} className={n.status === 'proposed' ? cn(css.card, css.wide, 'my-2') : 'border-b border-[color:var(--line)] py-4'}>
            {n.status === 'proposed' && <p className="pb-1 text-[13px] text-[color:var(--soft)]">A coworker suggests this{n.fromOutside && '. It had read text from a website, file or email, so check it'}</p>}
            <h3 className="font-semibold"><Plain text={n.topic} /></h3>
            <p className="whitespace-pre-wrap break-words"><Plain text={n.text} /></p>
            {n.before !== null && <p className="mt-2 text-sm text-[color:var(--soft)]">Now it says: <Plain text={n.before} /></p>}
            <p className="mt-1 text-[13px] text-[color:var(--faint)]">{[n.scope === 'project' && nameOf(n.projectId), n.scope !== 'me' && n.by, n.source && `from ${n.source}`, day(n.changedAt)].filter(Boolean).join(' · ')}</p>
            {n.canChange && (n.status === 'proposed'
              ? <span className="mt-3 flex gap-2"><button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void act(() => api('notes/answer', { id: n.id, yes: true, seen: n.text }))}>Keep it</button><button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => api('notes/answer', { id: n.id, yes: false, seen: n.text }))}>Throw away</button></span>
              : <span className="mt-1 flex gap-4 text-[13px]">
                  <button type="button" className={css.text} onClick={() => setEdit({ topic: n.topic, text: n.text, projectId: n.projectId ?? '', old: n.id })}>Change</button>
                  {n.canUndo && <button type="button" className={css.text} disabled={busy} onClick={() => void act(() => api('notes/undo', { id: n.id }))}>Undo last change</button>}
                  <button type="button" className={css.text} disabled={busy} onClick={() => { if (window.confirm(`Delete "${n.topic}" for good?`)) void act(() => api('notes/remove', { id: n.id })) }}>Delete</button>
                </span>)}
            {n.status === 'proposed' && !n.canChange && <p className="mt-2 text-[13px] text-[color:var(--soft)]">{n.scope === 'firm' ? 'An admin decides.' : 'The project lead decides.'}</p>}
          </li>
        ))}
      </ul>
      {data && list.length === 0 && !edit && <p className="mt-4 text-[color:var(--soft)]">Nothing here yet.</p>}
      </>}
    </div>
  )
}
