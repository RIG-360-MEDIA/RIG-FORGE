'use client'

import { useEffect, useState } from 'react'

import { visible } from '@/lib/coworkers/visible'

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
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.')
      return false
    } finally {
      setBusy(false)
      onDone()
    }
  }
  return { busy, error, act }
}
