'use client'

import { ArrowUp, MessageCircleQuestion, Plus, ScreenShare } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'
import type { How, Part } from '@/lib/coworkers/memory-typed'

import { sendFile, TOO_LONG } from './api'
import css from './coworkers.module.css'
import { changed, forSending, howOf, whole } from './typed'
import { useDictated } from './useDictated'
import { keepDraft, readDraft } from './drafts'
import { Waiting } from './FileCard'
import Mic from './Mic'
import { isSound, SOUNDS } from './parts'
import { sendRecording } from './Recordings'
import ScreenPick, { takePicture } from './ScreenPick'

interface ComposerProps { label: string; hint: string; max: number; disabled?: boolean; canHear?: boolean; onSend: (text: string, files: string[], justAsk: boolean, /** Which of the words were typed. */ parts: Part[]) => Promise<boolean>; start?: { text: string } | null; /** Whose words, and in which talk: half-written ones are kept. */ me?: string | null; talk: string; /** Offers a question beside the job. */ canAsk?: boolean; /** False while something must be settled first, such as what it costs. */ hold?: boolean; /** A long recording was sent to be written down. */ onRecording?: () => void; /** A file that is here already, to go with the next message. */ given?: { id: string; name: string } | null; children?: ReactNode | ((typed: { text: string; files: boolean }) => ReactNode) }
interface Added { key: number; name: string; size: number; id: string | null; problem: string | null }
const MAX_FILES = 10
const TYPES = '.pdf,.docx,.xlsx,.pptx,.doc,.xls,.ppt,.docm,.xlsm,.pptm,.xlsb,.odt,.ods,.odp,.zip,.txt,.csv,.md,.json,.xml,.png,.jpg,.jpeg'

/** One line that grows. Enter sends; Shift and Enter starts a new line. Words and files stay if sending fails. */
export default function Composer({ label, hint, max, disabled = false, canHear = false, onSend, start = null, me = null, talk, canAsk = false, hold = false, onRecording, given = null, children }: ComposerProps) {
  const [text, setWords] = useState('')
  const [asks, setAsks] = useState(false)
  const [files, setFiles] = useState<Added[]>([])
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState<HTMLCanvasElement | null>(null)
  const [canShow, setCanShow] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setCanShow(typeof navigator.mediaDevices?.getDisplayMedia === 'function') }, [])
  const [over, setOver] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const next = useRef(0)
  // The newest words, also for the microphone, which answers long after it was pressed.
  const words = useRef('')
  words.current = text
  const marks = useRef<Part[]>([])
  const setText = (t: string, how: How = 'typed', caret: number | null = null) => { marks.current = changed(marks.current, words.current, t, how, caret); words.current = t; setWords(t); keepDraft(me, talk, t) }
  useEffect(() => { const had = readDraft(me, talk); if (had && !words.current) { marks.current = whole(had, 'pasted'); setWords(had) } }, [me, talk])
  useEffect(() => { if (!canAsk) setAsks(false) }, [canAsk])
  useEffect(() => { if (given) setFiles((all) => (all.some((f) => f.id === given.id) ? all : [...all, { key: next.current++, name: given.name, size: 0, id: given.id, problem: null }])) }, [given])
  useEffect(() => {
    if (!start) return
    marks.current = whole(start.text, 'link')
    setWords(start.text)
    field.current?.focus()
  }, [start])
  useEffect(() => {
    const f = field.current
    if (!f) return
    f.style.height = 'auto'
    f.style.height = `${f.scrollHeight}px`
  }, [text])
  const ready = files.filter((f) => f.id !== null)
  const loading = files.some((f) => f.id === null && f.problem === null)
  const can = !busy && !disabled && !hold && !loading && (text.trim() !== '' || ready.length > 0)
  const add = async (list: readonly File[], forget = false) => {
    const sounds = onRecording ? list.filter((f) => isSound(f.name)) : []
    if (sounds.length > 0) {
      setProblem(null)
      for (const f of sounds) await sendRecording(f).catch((e: unknown) => setProblem(e instanceof Error ? e.message : 'Did not work.'))
      onRecording?.()
    }
    for (const f of list.filter((x) => !sounds.includes(x)).slice(0, Math.max(0, MAX_FILES - files.length))) {
      const key = next.current++
      setFiles((all) => [...all, { key, name: f.name, size: f.size, id: null, problem: null }])
      const got = await sendFile(f, forget).catch((e: unknown) => ({ problem: e instanceof Error ? e.message : 'Did not work.' }))
      setFiles((all) => all.map((x) => (x.key === key ? { ...x, ...got } : x)))
    }
    field.current?.focus()
  }
  const dictated = useDictated(words, setText)
  const send = async () => {
    if (!can) return
    // The words stay in the box: cutting them would lose what the person wrote.
    if (text.trim().length > max) return setProblem(TOO_LONG)
    setProblem(null)
    setBusy(true)
    const ok = await onSend(text.trim() || 'Look at the attached files.', ready.map((f) => f.id!), asks && ready.length === 0, forSending(marks.current, text))
    setBusy(false)
    if (ok) { setText(''); setFiles([]); setAsks(false) }
  }
  return (
    <form className={cn(css.box, over && css.over)} onSubmit={(e) => { e.preventDefault(); void send() }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]) }}>
      {files.length > 0 && (
        <div className={cn(css.added, 'flex w-full flex-wrap gap-2 pb-1 pt-1')} aria-live="polite">
          {files.map((f) => <Waiting key={f.key} name={f.name} size={f.size} note={f.problem ?? (f.id ? undefined : 'Adding')} onRemove={() => setFiles((all) => all.filter((x) => x.key !== f.key))} />)}
        </div>
      )}
      <input ref={picker} type="file" multiple hidden accept={onRecording ? `${TYPES},${SOUNDS}` : TYPES} aria-label="Files to attach" onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = '' }} />
      <button type="button" className={css.bare} aria-label="Attach files" title="Attach files" disabled={files.length >= MAX_FILES} onClick={() => picker.current?.click()}><Plus size={19} aria-hidden="true" /></button>
      {canShow && <button type="button" className={cn(css.bare, css.tool)} aria-label="Show a part of my screen" title="Show a part of my screen" disabled={files.length >= MAX_FILES} onClick={() => { setProblem(null); void takePicture().then(setShot, (e: Error) => setProblem(e.message)) }}><ScreenShare size={18} aria-hidden="true" /></button>}
      <textarea ref={field} aria-label={label} placeholder={asks ? 'Ask something. The job goes on.' : hint} rows={1} value={text} onChange={(e) => setText(e.target.value, howOf((e.nativeEvent as InputEvent).inputType), e.target.selectionEnd)}
        onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length > 0) { e.preventDefault(); void add(f) } }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      {canAsk && <button type="button" className={css.toggle} aria-pressed={asks} aria-label="Just ask" title="Just ask: the job goes on and does not notice" disabled={files.length > 0} onClick={() => { setAsks(!asks); field.current?.focus() }}><MessageCircleQuestion size={16} aria-hidden="true" /><span className="hidden sm:inline">Just ask</span></button>}
      {typeof children === 'function' ? children({ text, files: files.length > 0 }) : children}
      {canHear && <Mic onText={(t) => { dictated.add(t); field.current?.focus() }} onProblem={setProblem} />}
      <button type="submit" className={css.send} disabled={!can} aria-label="Send message"><ArrowUp size={18} strokeWidth={2.25} aria-hidden="true" /></button>
      {dictated.tidied && <p role="status" className="w-full pb-1 text-[13px] text-[color:var(--soft)]">{dictated.tidied.shown === 'tidy' ? 'Tidied up.' : 'As you said it.'} <button type="button" className={css.text} onClick={dictated.swap}>{dictated.tidied.shown === 'tidy' ? 'As I said it' : 'Tidied up'}</button></p>}
      {problem && <p role="alert" className="w-full pb-1 text-[13px] text-[color:var(--bad)]">{problem}</p>}
      {shot && <ScreenPick picture={shot} onUse={(f) => void add([f], true)} onClose={() => setShot(null)} />}
    </form>
  )
}
