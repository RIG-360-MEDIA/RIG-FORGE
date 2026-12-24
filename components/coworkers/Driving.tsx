'use client'

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'

import { cn } from '@/components/ui/cn'

import { api, sendBytes, type Waiting } from './api'
import { recordOf, wordsOf } from './asked'
import { Plain } from './bits'
import css from './coworkers.module.css'
import { HandsLine, keyEvent, modifiersOf, placeOn, type HandsEvent } from './hands'
import own from './live.module.css'
import { NO_ANSWER, wordsFor, type Live } from './useLive'

const BUTTONS = ['left', 'middle', 'right'] as const
const TAP = 8
const MOST_FILE = 20 * 1024 * 1024

interface DrivingProps { jobId: string; line: string; live: Live; src: string | null; away: boolean; site: string; what?: Waiting; onKeep: (keep: boolean) => void; onGive: (keepSignIn: boolean) => Promise<void> }

/** The person has the coworker's browser: the whole window is the website, with one bar above it. */
export default function Driving({ jobId, line, live, src, away, site, what, onKeep, onGive }: DrivingProps) {
  const [canKeep, setCanKeep] = useState(false)
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Mouse and keys do not get through. It ends by itself; what a press was answered does not. */
  const [lost, setLost] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const finger = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const at = useRef({ jobId, line })
  at.current = { jobId, line }
  const out = useMemo(() => new HandsLine(
    async (events) => { await api('browser/hands', { job: at.current.jobId, line: at.current.line, do: 'input', events }); setLost(null) },
    (e) => setLost(wordsFor(e))), [])
  const typed = live.passing === 'typed-text-waiting'
  const asks = live.asks ?? null
  useEffect(() => {
    api<{ possible: boolean }>('browser/sign-ins').then((s) => setCanKeep(s.possible), () => {})
    const was = document.activeElement
    return () => { out.drop(); if (was instanceof HTMLElement) was.focus() }
  }, [out])
  useEffect(() => { if (!typed && !asks) field.current?.focus() }, [typed, asks])

  const mouse = (e: { clientX: number; clientY: number; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, type: 'move' | 'down' | 'up' | 'wheel', more: Partial<HandsEvent & { kind: 'mouse' }> = {}): HandsEvent =>
    ({ kind: 'mouse', type, ...placeOn(field.current!.getBoundingClientRect(), e), modifiers: modifiersOf(e), ...more })
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'touch') { finger.current = { x: e.clientX, y: e.clientY, moved: false }; return }
    e.preventDefault()
    field.current?.focus()
    field.current?.setPointerCapture(e.pointerId)
    out.add(mouse(e, 'down', { button: BUTTONS[e.button] ?? 'left', clicks: Math.min(3, Math.max(1, e.detail)) }))
  }
  const move = (e: PointerEvent) => {
    const f = finger.current
    if (e.pointerType !== 'touch') return out.add(mouse(e, 'move', { button: e.buttons & 1 ? 'left' : 'none' }))
    if (!f || (!f.moved && Math.abs(e.clientX - f.x) + Math.abs(e.clientY - f.y) < TAP)) return
    // A finger that slides moves the page, as on every phone.
    out.add(mouse(e, 'wheel', { dx: f.x - e.clientX, dy: f.y - e.clientY }))
    finger.current = { x: e.clientX, y: e.clientY, moved: true }
  }
  const up = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return out.add(mouse(e, 'up', { button: BUTTONS[e.button] ?? 'left', clicks: Math.min(3, Math.max(1, e.detail)) }))
    if (finger.current && !finger.current.moved) out.add(mouse(e, 'move'), mouse(e, 'down', { button: 'left', clicks: 1 }), mouse(e, 'up', { button: 'left', clicks: 1 }))
    finger.current = null
  }
  const key = (e: KeyboardEvent, type: 'down' | 'up') => {
    // The way out of the website for someone without a mouse.
    if (e.key === 'F6') { e.preventDefault(); if (type === 'down') back.current?.focus(); return }
    const k = keyEvent(e, type)
    if (!k) return
    e.preventDefault()
    out.add(k)
  }
  /** Phone keyboards and keyboards that put words together write into the field first. */
  const wrote = (e: FormEvent<HTMLTextAreaElement>) => {
    const f = e.currentTarget
    if ((e.nativeEvent as InputEvent).isComposing || f.value === '') return
    out.add({ kind: 'text', text: f.value })
    f.value = ''
  }
  const before = (e: FormEvent) => {
    if ((e.nativeEvent as InputEvent).inputType !== 'deleteContentBackward') return
    const b = { key: 'Backspace', code: 'Backspace', number: 8, modifiers: 0 }
    out.add({ kind: 'key', type: 'down', ...b }, { kind: 'key', type: 'up', ...b })
  }
  const paste = (e: ClipboardEvent) => { e.preventDefault(); const text = e.clipboardData.getData('text/plain').slice(0, 20_000); if (text) out.add({ kind: 'text', text }) }
  const answer = (yes: boolean) => { out.add({ kind: 'answer', yes, ...(yes && asks?.type === 'prompt' ? { text: reply } : {}) }); setReply('') }
  const wants = !typed && !asks && live.wantsFile ? live.wantsFile : null
  const hand = async (files: readonly File[]): Promise<void> => {
    if (files.reduce((n, f) => n + f.size, 0) > MOST_FILE) return setProblem('This is too big. All files together may have 20 MB.')
    setBusy(true)
    setProblem(null)
    try {
      for (const [i, f] of files.entries()) await sendBytes(`browser/file?${new URLSearchParams({ job: jobId, line, more: i + 1 < files.length ? 'yes' : 'no' })}`, f, f.name)
    } catch (e) { setProblem(wordsFor(e)) }
    setBusy(false)
  }
  const give = async () => { setBusy(true); await out.done(); await onGive(keep); setBusy(false) }

  return (
    <div role="dialog" aria-modal="true" aria-label="You have the browser" className={own.screen}>
      <div className={own.bar}>
        <span className={own.where}><span className="font-medium">You have the browser</span>{site && <span className="text-[color:var(--soft)]"> · <Plain text={site} /></span>}</span>
        {canKeep && site && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Stay signed in to {site} for 30 days</label>}
        <button ref={back} type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void give()}>Give it back</button>
      </div>
      {what && <p className="text-sm text-[color:var(--soft)]"><Plain text={wordsOf(recordOf(what.details).what)} /></p>}
      {(problem || lost || away) && <p role="alert" className="text-sm text-[color:var(--bad)]">{away ? NO_ANSWER : problem ?? lost}</p>}
      {(live.closesInSeconds ?? 999) < 120 && <p role="status" className="text-sm text-[color:var(--soft)]">Nothing has happened here for a while. It closes in {Math.max(1, Math.ceil(live.closesInSeconds! / 60))} min unless you go on.</p>}
      {live.got && live.got.length > 0 && <p role="status" className="text-sm text-[color:var(--soft)]">Files from the site, for the coworker: <Plain text={live.got.map((g) => (g.kept ? g.name : `${g.name} (too big, not kept)`)).join(', ')} /></p>}
      <div className={own.room}>
        <div className={own.page}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private picture that is stored nowhere */}
          {src && <img src={src} alt="" draggable={false} />}
          <textarea ref={field} className={own.keys} aria-label="The website. Your mouse and keys go there. F6 goes back to the buttons." autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore="" data-lpignore="true"
            disabled={typed || asks !== null || wants !== null} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { finger.current = null }} onContextMenu={(e) => e.preventDefault()}
            onWheel={(e: WheelEvent) => out.add(mouse(e, 'wheel', { dx: Math.max(-5000, Math.min(5000, e.deltaX)), dy: Math.max(-5000, Math.min(5000, e.deltaY)) }))}
            onKeyDown={(e) => key(e, 'down')} onKeyUp={(e) => key(e, 'up')} onBeforeInput={before} onInput={wrote} onCompositionEnd={(e) => { const f = e.currentTarget; if (f.value) { out.add({ kind: 'text', text: f.value }); f.value = '' } }} onPaste={paste} />
          {typed && (
            <div role="alertdialog" aria-label="Text of the coworker" className={own.ask}>
              <p>The coworker typed something here that nobody has agreed to. Keep it? Then it counts as your own words.</p>
              <div className="mt-3 flex gap-2"><button type="button" className={cn(css.pill, css.solid)} onClick={() => onKeep(false)}>Throw it away</button><button type="button" className={css.pill} onClick={() => onKeep(true)}>Keep it</button></div>
            </div>
          )}
          {wants && (
            <div role="alertdialog" aria-label="The website wants a file" className={own.ask}>
              <p>The website wants a file from you. It goes to the website, not to the coworker.</p>
              <label className="mt-3 block text-sm">Choose it on this device <input type="file" multiple={wants.many} disabled={busy} className="mt-1 block" onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length > 0) void hand(f) }} /></label>
              <div className="mt-3 flex gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => out.add({ kind: 'file', cancel: true })}>Not now</button></div>
            </div>
          )}
          {!typed && asks && (
            <div role="alertdialog" aria-label="The website asks" className={own.ask}>
              <p className="whitespace-pre-wrap break-words">{asks.type === 'beforeunload' ? 'Leave this page? What you typed there may be lost.' : <Plain text={asks.text} />}</p>
              {asks.type === 'prompt' && <span className={cn(css.answer, 'mt-3')}><input aria-label="Your answer to the website" maxLength={2000} autoComplete="off" value={reply} onChange={(e) => setReply(e.target.value)} /></span>}
              <div className="mt-3 flex gap-2"><button type="button" className={cn(css.pill, css.solid)} onClick={() => answer(true)}>OK</button>{asks.type !== 'alert' && <button type="button" className={css.pill} onClick={() => answer(false)}>Cancel</button>}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
