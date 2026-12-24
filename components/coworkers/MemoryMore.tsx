'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { LessonsJob } from '@/lib/coworkers/memory-lessons'
import type { WeekAnswer, WeekAsk } from '@/lib/coworkers/memory-week'

import { api, sendFile, type Sent } from './api'
import css from './coworkers.module.css'
import { Plain } from './Knows'

const words = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.')
const FOR: Record<WeekAsk['notes'][number]['scope'], string> = { me: 'about you', project: 'for a project', firm: 'for the whole company' }
const BUTTON: Record<WeekAsk['kind'], Partial<Record<WeekAnswer, string>>> = {
  wrong: { forget: 'Forget it', keep: 'It is right, keep it' },
  ended: { keep: 'Yes, it is over', 'still-true': 'No, it is still true', forget: 'Forget it for good' },
  same: { one: 'Yes, keep the newer one', keep: 'No, keep both' },
  unused: { keep: 'Keep it', forget: 'Forget it' },
}

/** On the first screen: one quiet line, only when there is something to ask. */
export function WeekLine({ onOpen }: { onOpen: () => void }) {
  const [n, setN] = useState(0)
  // It is only a hint. When it cannot be read, the page works without it.
  useEffect(() => { api<{ asks: WeekAsk[] }>('notes/week').then((d) => setN(d.asks.length)).catch(() => setN(0)) }, [])
  return n === 0 ? null : <p className="text-center text-sm"><button type="button" className={css.text} onClick={onOpen}>{n === 1 ? 'One small question' : `${n} small questions`} about what coworkers remember</button></p>
}

/** At most three questions a week. Nothing changes without a press. */
export function WeekCard({ onChanged }: { onChanged: () => void }) {
  const [asks, setAsks] = useState<WeekAsk[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api<{ asks: WeekAsk[] }>('notes/week').then((d) => setAsks(d.asks)), [])
  useEffect(() => { load().catch((e: unknown) => setError(words(e))) }, [load])
  const say = async (id: string, answer: WeekAnswer) => {
    setBusy(true)
    setError(null)
    await api('notes/week', { id, answer }).catch((e: unknown) => setError(words(e)))
    await load().catch(() => {})
    onChanged()
    setBusy(false)
  }
  if (asks.length === 0) return error ? <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p> : null
  return (
    <section aria-label="Small questions about what they remember" className="mt-5 flex flex-col gap-3">
      {asks.map((a) => (
        <div key={a.id} className={cn(css.card, css.wide)}>
          <h3 className="font-semibold">{a.question}</h3>
          {a.notes.map((n) => (
            <div key={n.id} className="mt-2">
              <p className="whitespace-pre-wrap break-words"><Plain text={n.topic} />: <Plain text={n.text} /></p>
              <p className="text-[13px] text-[color:var(--faint)]">{[FOR[n.scope], `noted ${n.saidOn}`, n.until && `until ${n.until}`].filter(Boolean).join(' · ')}</p>
            </div>
          ))}
          <div className="mt-3 flex flex-wrap gap-2">{a.answers.map((x) => <button key={x} type="button" className={css.pill} disabled={busy} onClick={() => void say(a.id, x)}>{BUTTON[a.kind][x] ?? x}</button>)}</div>
        </div>
      ))}
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}
    </section>
  )
}

interface Jobs { jobs: Array<Sent<LessonsJob>>; most: number }
const ENDED = new Set(['done', 'stopped', 'failed'])
/** Give some older letters, and a coworker says what they have in common. Each lesson waits for a yes in the list of notes. */
export function Letters({ firm, isAdmin, onChanged, onJob }: { firm: boolean; isAdmin: boolean; onChanged: () => void; onJob: (id: string) => void }) {
  const [data, setData] = useState<Jobs | null>(null)
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([])
  const [error, setError] = useState<string | null>(null)
  const [told, setTold] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const load = useCallback(() => api<Jobs>('notes/lessons').then(setData), [])
  useEffect(() => { load().catch((e: unknown) => setError(words(e))) }, [load])
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    setTold(null)
    await fn().catch((e: unknown) => setError(words(e)))
    await load().catch(() => {})
    setBusy(false)
  }
  const most = data?.most ?? 0
  const add = (list: FileList | null) => run(async () => {
    const chosen = [...(list ?? [])]
    if (pick.current) pick.current.value = ''
    if (files.length + chosen.length > most) throw new Error(`Choose at most ${most} files.`)
    for (const f of chosen) { const one = await sendFile(f); setFiles((all) => [...all, { id: one.id, name: one.name }]) }
  })
  const learn = () => run(async () => { const { id } = await api<{ id: string }>('notes/lessons', { what: 'learn', files: files.map((f) => f.id), forTheFirm: firm }); setFiles([]); onJob(id) })
  const forget = (jobId: string) => run(async () => {
    const r = await api<{ forgotten: number; left: number; held: number }>('notes/lessons', { what: 'forget', jobId })
    onChanged()
    const other = r.left - r.held
    setTold([`${r.forgotten} forgotten.`, r.held > 0 && `${r.held} stay: an admin keeps them for now.`, other > 0 && `${other} stay: ${isAdmin ? 'only the lead of the project can delete them' : 'only an admin can delete them'}.`].filter(Boolean).join(' '))
  })
  return (
    <details className="mt-6 border-t border-[color:var(--line)] pt-4">
      <summary className="cursor-pointer font-medium">Learn from older letters</summary>
      <p className="mt-2 text-sm text-[color:var(--soft)]">Give up to {most} older letters or offers. A coworker reads them and suggests what they have in common, such as how you begin and end. Nothing is used before a yes{firm && !isAdmin ? ' of an admin' : ''}.</p>
      {files.length > 0 && <ul aria-label="Files to learn from" className="mt-3 flex flex-col gap-1 text-sm">{files.map((f) => <li key={f.id} className="flex items-center gap-3 break-all">{f.name}<button type="button" className={css.text} disabled={busy} aria-label={`Leave out ${f.name}`} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>Leave out</button></li>)}</ul>}
      <input ref={pick} type="file" multiple hidden aria-label="Older letters" onChange={(e) => void add(e.target.files)} />
      <span className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={css.pill} disabled={busy || !data || files.length >= most} onClick={() => pick.current?.click()}>Add files</button>
        {files.length > 0 && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void learn()}>Learn from {files.length === 1 ? 'this file' : `these ${files.length} files`}</button>}
      </span>
      {(data?.jobs ?? []).map((j) => (
        <div key={j.jobId} className="mt-4 text-sm">
          <p>{new Date(j.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}: {ENDED.has(j.status) ? `${j.lessons.length} learned` : 'still reading'} <button type="button" className={css.text} onClick={() => onJob(j.jobId)}>Open the talk</button></p>
          <ul className="mt-1 list-disc pl-5">{j.lessons.map((l) => <li key={l.id}><Plain text={l.text} />{l.status === 'proposed' && <span className="text-[color:var(--soft)]"> (waits for a yes)</span>}</li>)}</ul>
          {j.lessons.length > 0 && <button type="button" className={cn(css.text, 'mt-1')} disabled={busy} onClick={() => { if (window.confirm('Forget everything learned from these letters?')) void forget(j.jobId) }}>Forget all of this</button>}
        </div>
      ))}
      {told && <p role="status" className="mt-3 text-sm">{told}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
    </details>
  )
}
