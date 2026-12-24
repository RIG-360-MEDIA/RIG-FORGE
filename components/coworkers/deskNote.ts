'use client'

import { useEffect, useRef } from 'react'

import type { Choices, Line, Waiting } from './api'

/** Kept in this browser only: a note on the screen belongs to one PC. */
const at = (me: string): string => `coworkers-desk-note:${me}`
export const canNote = (): boolean => typeof window !== 'undefined' && 'Notification' in window
export function wantsNote(me: string | null): boolean {
  if (!me || !canNote() || Notification.permission !== 'granted') return false
  try { return window.localStorage.getItem(at(me)) === 'on' } catch { return false }
}
/** False when the browser says no. */
export async function setNote(me: string, on: boolean): Promise<boolean> {
  if (on && (!canNote() || (await Notification.requestPermission()) !== 'granted')) return false
  try { window.localStorage.setItem(at(me), on ? 'on' : 'off'); return true } catch { return false }
}

const SAYS: Record<string, string> = { you: 'needs you', done: 'is finished', partly: 'finished a part', failed: 'could not finish' }

/** Tells the person on their own screen, while they look elsewhere. No word of the job itself: others may see the screen. */
export function useDeskNote({ choices, jobs, forOthers, nameOf }: { choices: Choices | null; jobs: Line[]; forOthers: Waiting[]; nameOf: (id: string) => string }): void {
  const before = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    if (!choices) return
    const now = new Map([...jobs.map((j) => [j.id, j.stand] as const), ...forOthers.map((w) => [w.jobId, 'you'] as const)])
    const had = before.current
    before.current = now
    // What stood there when the page was opened is no news.
    if (!had || had.size === 0 || document.hasFocus() || choices.notices === 'none' || !wantsNote(choices.me)) return
    for (const [id, stand] of now) {
      if (had.get(id) === stand || !SAYS[stand] || (choices.notices === 'needed' && (stand === 'done' || stand === 'partly'))) continue
      const who = nameOf(jobs.find((j) => j.id === id)?.coworkerId ?? forOthers.find((w) => w.jobId === id)?.coworkerId ?? '')
      const note = new Notification(`${who} ${SAYS[stand]}`, { tag: id, body: 'Open Forge to see it.' })
      note.onclick = () => { window.focus(); note.close() }
    }
  }, [choices, jobs, forOthers, nameOf])
}
