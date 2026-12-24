'use client'

import { Eye } from 'lucide-react'
import { useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, ApiError, type Job } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'
import own from './live.module.css'
import Driving from './Driving'
import { websiteMoves } from './parts'
import { NO_ANSWER, useBrowserState, useLive, wordsFor } from './useLive'

const siteOf = (address: string | null | undefined): string => { try { return new URL(address ?? '').hostname.replace(/^www\./, '') } catch { return '' } }
const KEPT: Record<string, string> = {
  kept: 'The sign-in is kept for 30 days. You can remove it in Settings.', 'nothing-to-keep': 'There was no sign-in to keep.', 'no-key': 'The sign-in could not be kept: this Forge has no safe place for it.',
  'too-big': 'The sign-in could not be kept: it is too big.', 'too-many': 'The sign-in could not be kept: there are 50 already. Remove one in Settings.',
}

/**
 * What the coworker sees in its own browser. One quiet line until the person opens it, or until the coworker asks for
 * help. Who has the mouse is read from the picture, never guessed from a press.
 */
export default function LiveView({ job, asksHelp }: { job: Job; asksHelp: boolean }) {
  const steps = websiteMoves([...job.steps, ...job.team.flatMap((h) => h.steps)])
  const { state, address, look } = useBrowserState(job.id, steps + (asksHelp ? 1 : 0))
  const [opened, setOpened] = useState<boolean | null>(null)
  const [mine, setMine] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const wants = useRef(false)
  const show = state === 'open' && (opened ?? asksHelp)
  const take = async (line: string, keep?: boolean): Promise<void> => {
    await api('browser/hands', { job: job.id, line, do: 'take', ...(keep === undefined ? {} : { keep }) }).catch((e: unknown) => { if (!(e instanceof ApiError && e.why === 'typed-text-waiting')) throw e })
  }
  const live = useLive(job.id, show, {
    // A new line does not have the wheel yet: whoever drove takes it again.
    onLine: (line) => { if (wants.current) void take(line).catch(() => {}) },
    onEnd: () => { wants.current = false; setMine(false); look() },
  })
  if (state === 'unknown' || state === 'none') return null
  if (state === 'away') return <p role="status" className={own.row}>{NO_ANSWER}</p>
  if (state === 'closed') return asksHelp && steps > 0 ? <p className={own.row}>The page was closed in the meantime. Press &quot;I did it&quot;, and the coworker opens it again and asks you once more.</p> : null

  const site = siteOf(live.live?.address ?? address)
  const begin = async (): Promise<void> => {
    if (!live.line) return
    setBusy(true); setNote(null)
    wants.current = true
    try { await take(live.line); setMine(true) } catch (e) { wants.current = false; setNote(wordsFor(e)) }
    setBusy(false)
  }
  const give = async (keepSignIn: boolean): Promise<void> => {
    wants.current = false
    try {
      const r = await api<{ signIn?: string }>('browser/hands', { job: job.id, line: live.line ?? '', do: 'give', ...(keepSignIn ? { keepSignIn } : {}) })
      setNote(r.signIn ? KEPT[r.signIn] ?? null : null)
    } catch (e) { setNote(wordsFor(e)) }
    setMine(false)
  }
  const drives = live.live?.hands === 'person'
  return (
    <div>
      <p className={own.row}>
        <Eye size={15} aria-hidden="true" />
        <span className="min-w-0 break-words">{asksHelp ? 'Its browser is open' : 'Works in its own browser'}{site && <> on <Plain text={site} /></>}</span>
        <button type="button" className={css.text} aria-expanded={show} onClick={() => { setNote(null); setOpened(!show) }}>{show ? 'Hide' : 'Watch'}</button>
      </p>
      {show && (
        <>
          <div className={own.frame}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a private picture that is stored nowhere */}
            {live.src ? <img src={live.src} alt={`What the coworker sees${site ? ` on ${site}` : ''}`} /> : <p role="status" className={own.empty}>{live.away ? NO_ANSWER : drives ? 'You have this browser open in another window.' : 'Opening the picture'}</p>}
          </div>
          {live.away && live.src && <p role="status" className="mt-2 text-sm text-[color:var(--soft)]">{NO_ANSWER} This is the last picture.</p>}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" className={cn(css.pill, asksHelp && css.solid)} disabled={busy || mine || live.away || !live.line} onClick={() => void begin()}>{mine && !drives ? 'Wait a moment' : 'Take over'}</button>
            <span className="text-[13px] text-[color:var(--faint)]">{mine && !drives ? 'The coworker is finishing one step.' : 'You get its mouse and keys. It waits for you.'}</span>
          </div>
        </>
      )}
      {note && <p role="status" className="mt-2 pl-[15px] text-sm text-[color:var(--soft)]">{note}</p>}
      {mine && (drives || live.live?.passing === 'typed-text-waiting') && live.line && (
        <Driving jobId={job.id} line={live.line} live={live.live!} src={live.src} away={live.away} site={site} what={job.waiting.find((w) => w.kind === 'help')} onKeep={(keep) => void take(live.line!, keep).catch(() => {})} onGive={give} />
      )}
    </div>
  )
}
