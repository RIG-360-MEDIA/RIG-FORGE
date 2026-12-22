'use client'

import { ArrowUp } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import css from './coworkers.module.css'

interface ComposerProps { label: string; hint: string; max: number; disabled?: boolean; onSend: (text: string) => Promise<boolean>; start?: { text: string } | null; children?: ReactNode }

/** One line that grows. Enter sends; Shift and Enter starts a new line. The words stay if sending fails. */
export default function Composer({ label, hint, max, disabled = false, onSend, start = null, children }: ComposerProps) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!start) return
    setText(start.text)
    field.current?.focus()
  }, [start])
  useEffect(() => {
    const f = field.current
    if (!f) return
    f.style.height = 'auto'
    f.style.height = `${f.scrollHeight}px`
  }, [text])
  const can = !busy && !disabled && text.trim() !== ''
  const send = async () => {
    if (!can) return
    setBusy(true)
    const ok = await onSend(text)
    setBusy(false)
    if (ok) setText('')
  }
  return (
    <form className={css.box} onSubmit={(e) => { e.preventDefault(); void send() }}>
      <textarea ref={field} aria-label={label} placeholder={hint} rows={1} maxLength={max} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      {children}
      <button type="submit" className={css.send} disabled={!can} aria-label="Send message"><ArrowUp size={18} strokeWidth={2.25} aria-hidden="true" /></button>
    </form>
  )
}
