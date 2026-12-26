import { useEffect, useRef, useState } from 'react'

import { api, ApiError, pieces } from './api'

const AGAIN_MS = 10_000
export interface Live { open: boolean; no: number; picture?: string; title?: string; address?: string; hands?: 'person' | 'coworker'; asks?: { type: string; text: string } | null; passing?: 'waiting' | 'typed-text-waiting' | null; closesInSeconds?: number; wantsFile?: { many: boolean }; got?: Array<{ name: string; kept: boolean }> }
interface Line { line: string; everyMs: number }
/** `none`: this installation has no browser of its own, so nothing is shown at all. */
export type BrowserState = 'unknown' | 'none' | 'away' | 'closed' | 'open'

const AWAY: readonly string[] = ['own-browser-away', 'own-browser-broken', 'took-too-long', 'browser-stopped', 'unreachable']
export const isAway = (e: unknown): boolean => e instanceof ApiError && AWAY.includes(e.why)
export const NO_ANSWER = 'The coworker\u2019s browser does not answer just now.'
export const wordsFor = (e: unknown): string => (isAway(e) || !(e instanceof Error) ? NO_ANSWER : e.message)
let hasNone = false

/** Is there a page open in this job? Asked when the talk opens and after each step on a website, never on and on. */
export function useBrowserState(jobId: string, steps: number): { state: BrowserState; address: string | null; look: () => void } {
  const [now, setNow] = useState<{ state: BrowserState; address: string | null }>({ state: 'unknown', address: null })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (steps === 0 || hasNone) return
    let over = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async (): Promise<void> => {
      try {
        const s = await api<{ open: boolean; address?: string }>('browser/state', { job: jobId })
        if (!over) setNow({ state: s.open ? 'open' : 'closed', address: s.address ?? null })
      } catch (e) {
        if (over) return
        if (e instanceof ApiError && e.why === 'no-own-browser') { hasNone = true; return setNow({ state: 'none', address: null }) }
        if (!isAway(e)) return setNow({ state: 'closed', address: null })
        setNow({ state: 'away', address: null })
        timer = setTimeout(() => void ask(), AGAIN_MS)
      }
    }
    void ask()
    return () => { over = true; clearTimeout(timer) }
  }, [jobId, steps, turn])
  return { ...now, look: () => setTurn((n) => n + 1) }
}

/**
 * The picture of now, each new one as soon as the page looks different, only while it is on the screen. A line that ended is begun anew by itself;
 * `onLine` hears of each new one, so that whoever drove takes the wheel again.
 */
export function useLive(jobId: string, on: boolean, o: { onLine: (line: string) => void; onEnd: () => void }): { live: Live | null; src: string | null; away: boolean; line: string | null } {
  const [live, setLive] = useState<Live | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [away, setAway] = useState(false)
  const [line, setLine] = useState<string | null>(null)
  const told = useRef(o)
  told.current = o
  useEffect(() => {
    if (!on) return
    let over = false
    let stop = new AbortController()
    // Nobody looks at a hidden page: the pictures stop at once, and go on when it is seen again.
    const hidden = (): void => { if (document.hidden) stop.abort() }
    document.addEventListener('visibilitychange', hidden)
    const rest = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms) })
    const go = async (): Promise<void> => {
      let at: Line | null = null
      let no: number | undefined
      while (!over) {
        if (document.hidden) { await rest(500); continue }
        try {
          if (!at) {
            at = await api<Line>('browser/view', { job: jobId, mode: 'drive' })
            if (over) return
            no = undefined
            setLine(at.line)
            told.current.onLine(at.line)
          }
          stop = new AbortController()
          for await (const l of pieces<Live>('browser/stream', { job: jobId, line: at.line, ...(no === undefined ? {} : { since: no }) }, stop.signal)) {
            if (over) return
            setAway(false)
            if (!l.open) { setLive(null); setSrc(null); return told.current.onEnd() }
            no = l.no
            const { picture, ...rest } = l
            setLive(rest)
            if (picture) setSrc(`data:image/jpeg;base64,${picture}`)
          }
        } catch (e) {
          if (over) return
          if (stop.signal.aborted) continue
          at = null
          if (e instanceof ApiError && e.why === 'no-page-open') { setLive(null); setSrc(null); return told.current.onEnd() }
          if (!(e instanceof ApiError && e.why === 'line-ended')) { setAway(true); await rest(isAway(e) ? AGAIN_MS : 2000) }
          continue
        }
        await rest(50)
      }
    }
    void go()
    return () => { over = true; stop.abort(); document.removeEventListener('visibilitychange', hidden); setLive(null); setSrc(null); setLine(null) }
  }, [jobId, on])
  return { live, src, away, line }
}
