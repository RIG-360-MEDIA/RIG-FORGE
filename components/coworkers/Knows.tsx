'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'
import type { WeekAsk } from '@/lib/coworkers/memory-week'
import { visible } from '@/lib/coworkers/visible'

import { api, type Choices, type Note, type Sent } from './api'
import { Small } from './bits'
import Books from './Books'
import css from './coworkers.module.css'
import Drafts from './DraftCards'
import FirmAbout from './FirmAbout'
import Forget from './Forget'
import Lessons from './Lessons'
import MemoryWeek from './MemoryWeek'
import NoteRow from './NoteRow'
import { spanOf } from './noteWords'
import Registers from './Registers'
import WhenSaid from './WhenSaid'

type Scope = Note['scope']
const TABS: Array<[Scope, string, string]> = [
  ['me', 'About me', 'Only you can see this. Coworkers use it in your jobs.'],
  ['project', 'Projects', 'Everyone on a project can see its notes. They stay inside that project.'],
  ['firm', 'Company', 'How your company works. All coworkers use it; admins decide what goes in.'],
]
interface Ended { id: string; scope: Scope; projectId: string | null; topic: string; text: string; from: string | null; until: string | null }
interface Data { notes: Note[]; ended: Ended[]; week: Array<Sent<WeekAsk>>; memoryOn: boolean; learning: boolean; isAdmin: boolean }
interface Edit { topic: string; text: string; projectId: string; onlyFor: string; old: Note | null; changed: boolean }
const NEW: Edit = { topic: '', text: '', projectId: '', onlyFor: '', old: null, changed: false }
/** The small card about the person stands first. */
const CARD = 'About this person'
/** Hidden characters show as marks, so nothing is accepted unseen. */
export const Plain = ({ text }: { text: string }) => <>{visible(text).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>

/** Its inside is only asked for once it is opened. */
function Fold({ name, children }: { name: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details className="mt-4" onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open) }}><summary className={css.fold}>{name}</summary>{open && children}</details>
}

/** Everything coworkers remember or know that this person may see, with the way to change or delete it. */
export default function Knows({ projects, coworkers, models, start, first, onJob }: { projects: Array<{ id: string; name: string }>; coworkers: Array<{ id: string; name: string }>; onJob: (id: string) => void; models: Choices['models']; /** Opened by the bell. */ start?: string; first?: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<Scope>('me')
  /** Documents and lists stand beside the notes. */
  const [other, setOther] = useState<'books' | 'lists' | null>(start === 'books' || start === 'lists' ? start : null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [forget, setForget] = useState<Ended | null>(null)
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
  const list = [...(data?.notes.filter((n) => n.scope === tab) ?? [])].sort((a, b) => Number(b.topic === CARD) - Number(a.topic === CARD))
  const ended = data?.ended.filter((n) => n.scope === tab) ?? []
  const mateOf = (id: string): string => coworkers.find((c) => c.id === id)?.name ?? 'One coworker'
  const about = TABS.find(([id]) => id === tab)!
  const nameOf = (id: string | null): string => projects.find((p) => p.id === id)?.name ?? 'A project'
  const mayAdd = tab === 'me' || (tab === 'firm' ? data?.isAdmin : projects.length > 0)
  const save = async () => {
    if (!edit) return
    if (await act(() => api('notes', { scope: tab, projectId: tab === 'project' ? edit.projectId : null, topic: edit.topic, text: edit.text, ...(edit.old ? { replaces: edit.old.id, changed: edit.changed } : {}), ...(edit.onlyFor ? { onlyFor: edit.onlyFor } : {}) }))) setEdit(null)
  }
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">What they know</h2>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Whose notes">
        {TABS.map(([id, name]) => {
          const asks = data?.notes.filter((n) => n.scope === id && n.status === 'proposed').length ?? 0
          return <button key={id} type="button" aria-pressed={other === null && tab === id} className={cn(css.pill, other === null && tab === id && css.solid)} onClick={() => { setOther(null); setTab(id); setEdit(null); setError(null) }}>{name}{asks > 0 && <span aria-label={`${asks} to check`}>{asks}</span>}</button>
        })}
        {([['lists', 'Lists'], ['books', 'Documents']] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={other === id} className={cn(css.pill, other === id && css.solid)} onClick={() => setOther(id)}>{name}</button>)}
      </div>
      {other === 'books' ? <Books models={models} isAdmin={data?.isAdmin ?? false} first={first} /> : other === 'lists' ? <Registers projects={projects} isAdmin={data?.isAdmin ?? false} first={first} /> : <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">{about[2]}</p>
      {tab === 'me' && data && (
        <label className="mt-3 flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={data.memoryOn} disabled={busy} onChange={(e) => void act(() => api('notes/memory', { on: e.target.checked }))} />Let coworkers remember things about me</label>
      )}
      {tab === 'me' && data?.memoryOn && (
        <label className="mt-3 flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={data.learning} disabled={busy} onChange={(e) => void act(() => api('notes/memory', { learning: e.target.checked }))} />Learn from my talks and from how I change drafts</label>
      )}
      {tab === 'me' && data && <MemoryWeek asks={data.week} busy={busy} act={act} />}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {mayAdd && !edit && <button type="button" className={cn(css.pill, 'mt-5')} onClick={() => setEdit({ ...NEW, projectId: projects[0]?.id ?? '' })}>Add a note</button>}
      {edit && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save() }}>
          {tab === 'project' && edit.old === null && <label className={css.label}>Project<select className={css.field} value={edit.projectId} onChange={(e) => setEdit({ ...edit, projectId: e.target.value })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          <label className={css.label}>Name<input autoFocus={edit.old === null} required readOnly={edit.old !== null} maxLength={120} className={css.field} value={edit.topic} placeholder="Letters" onChange={(e) => setEdit({ ...edit, topic: e.target.value })} /></label>
          <label className={css.label}>Note<textarea aria-label="Note" autoFocus={edit.old !== null} required maxLength={4000} rows={4} className={css.field} value={edit.text} placeholder="Sign my letters as Ar. A. Sharma" onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></label>
          {edit.old && <p className="text-[13px] text-[color:var(--soft)]">{edit.changed ? 'The old one stays, with the days it was true.' : 'The old one was a mistake and is replaced.'}</p>}
          {!edit.old && coworkers.length > 0 && <label className={css.label}>For whom<select className={css.field} value={edit.onlyFor} onChange={(e) => setEdit({ ...edit, onlyFor: e.target.value })}><option value="">All coworkers</option>{coworkers.map((c) => <option key={c.id} value={c.id}>Only {c.name}</option>)}</select></label>}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setEdit(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-4 flex flex-col">
        {list.map((n) => <NoteRow key={n.id} note={n} project={n.scope === 'project' ? nameOf(n.projectId) : null} only={n.onlyFor && mateOf(n.onlyFor)} busy={busy} act={act} onEdit={({ note, changed }) => { setEdit({ topic: note.topic, text: note.text, projectId: note.projectId ?? '', onlyFor: note.onlyFor ?? '', old: note, changed }); window.scrollTo?.({ top: 0 }) }} />)}
      </ul>
      {data && list.length === 0 && !edit && <p className="mt-4 text-[color:var(--soft)]">Nothing here yet.</p>}
      {ended.length > 0 && (
        <details className="mt-6">
          <summary className={css.fold}>What was true before</summary>
          <ul className="pt-1">{ended.map((n) => <li key={n.id} className="border-b border-[color:var(--line)] py-3 text-sm"><span className="font-medium"><Plain text={n.topic} /></span>: <Plain text={n.text} /><span className="block text-[13px] text-[color:var(--soft)]">{spanOf(n.from, n.until)}</span><span className="flex gap-4 text-[13px]"><Small off={busy} label={`${n.topic} is true again`} onClick={() => void act(() => api('notes/change', { id: n.id, do: 'back' }))}>It is true again</Small><Small off={busy} label={`Forget ${n.topic}`} onClick={() => setForget(n)}>Forget</Small></span>{forget?.id === n.id && <Forget note={n} busy={busy} onClose={() => setForget(null)} onForget={() => void act(() => api('notes/remove', { id: n.id }))} />}</li>)}</ul>
        </details>
      )}
      {tab === 'firm' && <Fold name="About our company"><FirmAbout onChanged={() => void load()} /></Fold>}
      {tab === 'me' && <Fold name="Say something when it comes up"><WhenSaid /></Fold>}
      {tab === 'me' && <Fold name="How my drafts go out"><Drafts nameOf={mateOf} /></Fold>}
      {tab !== 'project' && <Fold name="Learn from older letters"><Lessons firm={tab === 'firm'} onJob={onJob} /></Fold>}
      </>}
    </div>
  )
}
