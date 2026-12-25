'use client'

import { useCallback, useEffect, useState } from 'react'

import { visible } from '@/lib/coworkers/visible'

import { api } from './api'
import css from './coworkers.module.css'
import { useLastWords } from './lastWords'

/** Hidden and direction-changing characters show as marks, and each value stands alone, so nothing reads as something else. */
export function Plain({ text }: { text: string }) {
  return <bdi>{visible(text).map((p, i) => (p.mark ? <mark key={i} className="rounded bg-status-warning/30 px-1 text-xs text-[color:var(--ink)]">{p.text}</mark> : <span key={i}>{p.text}</span>))}</bdi>
}

const HOUR: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
/** "4:32 pm" today, "Friday 9:00 am" this week, else with the date. */
export function when(at: string): string {
  const d = new Date(at)
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString('en-IN', HOUR)
  const near = Math.abs(d.getTime() - Date.now()) < 6 * 86_400_000
  return `${d.toLocaleDateString('en-IN', near ? { weekday: 'long' } : { day: 'numeric', month: 'short', year: 'numeric' })} ${d.toLocaleTimeString('en-IN', HOUR)}`
}
export const howLong = (ms: number): string => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} min` : `${Math.floor(ms / 3_600_000)} h ${Math.floor((ms % 3_600_000) / 60_000)} min`)

/** False for the first half second: a click meant for what stood there before must not land on a new card. */
export function useReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => { const t = setTimeout(() => setReady(true), 500); return () => clearTimeout(t) }, [])
  return ready
}

/** Runs one action at a time and keeps its problem in plain words. */
export function useAct(onDone: () => void): { busy: boolean; error: string | null; act: (fn: () => Promise<unknown>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = useLastWords(error)
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      const words = e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.'
      setError(words)
      refused(words)
      return false
    } finally {
      setBusy(false)
      onDone()
    }
  }
  return { busy, error, act }
}

export const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong. Nothing was changed.')
export interface Loaded<T> { data: T | null; busy: boolean; error: string | null; load: () => Promise<void>; /** Does one thing, then loads again. True when it worked. */ act: (fn: () => Promise<unknown>) => Promise<boolean> }
/** One list from the server, and what is done with it. Its problem stays readable after it was loaded again. */
export function useLoad<T>(path: string): Loaded<T> {
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = useLastWords(error)
  const load = useCallback(() => api<T>(path).then(setData), [path])
  useEffect(() => { setData(null); setError(null); load().catch((e: unknown) => setError(wordsOf(e))) }, [load])
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    let ok = true
    await fn().catch((e: unknown) => { ok = false; setError(wordsOf(e)); refused(wordsOf(e)) })
    await load().catch(() => {})
    setBusy(false)
    return ok
  }
  return { data, busy, error, load, act }
}

/** Once, when it appears: words below the edge of the screen are words nobody reads. */
const intoView = (e: HTMLElement | null): void => e?.scrollIntoView({ block: 'nearest' })
export const Trouble = ({ words }: { words: string | null }) => (words ? <p ref={intoView} role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{words}</p> : null)
/** A small press inside a line. `sure`: a question first, for what cannot be brought back. */
export const Small = ({ onClick, off, sure, label, children }: { onClick: () => void; off?: boolean; sure?: string; label?: string; children: string }) => (
  <button type="button" className={css.text} disabled={off} aria-label={label} onClick={() => { if (!sure || window.confirm(sure)) onClick() }}>{children}</button>
)
/** One quiet line of a list. */
export const LINE = 'border-b border-[color:var(--line)] py-4'
export const SOFT = 'text-[13px] text-[color:var(--soft)]'
/** Brings the one a link asked for into view, once. */
export function useShowOnce(id: string | undefined, ready: boolean): void {
  useEffect(() => { if (id && ready) document.getElementById(`at-${id}`)?.scrollIntoView({ block: 'center' }) }, [id, ready])
}
