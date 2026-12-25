'use client'

import { Mic as MicIcon, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { sendVoice } from './api'
import css from './coworkers.module.css'

const LONGEST_MS = 2 * 60_000

/** Press, speak, press again. The words land in the message box for the person to read: nothing is sent by voice. */
export default function Mic({ onText, onProblem }: { onText: (text: string) => void; onProblem: (why: string | null) => void }) {
  const [state, setState] = useState<'off' | 'on' | 'reading'>('off')
  const rec = useRef<MediaRecorder | null>(null)
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true; if (rec.current?.state === 'recording') rec.current.stop() } }, [])
  const begin = async () => {
    onProblem(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      return onProblem('The microphone is not allowed. Allow it for this site in your browser.')
    }
    if (gone.current) return stream.getTracks().forEach((t) => t.stop())
    const parts: Blob[] = []
    const r = new MediaRecorder(stream)
    rec.current = r
    const stop = setTimeout(() => { if (r.state === 'recording') r.stop() }, LONGEST_MS)
    r.ondataavailable = (e) => { if (e.data.size > 0) parts.push(e.data) }
    r.onstop = async () => {
      clearTimeout(stop)
      stream.getTracks().forEach((t) => t.stop())
      if (gone.current) return
      setState('reading')
      try {
        onText(await sendVoice(new Blob(parts)))
      } catch (e) {
        onProblem(e instanceof Error ? e.message : 'Did not work.')
      }
      setState('off')
    }
    r.start()
    setState('on')
  }
  return (
    <button type="button" className={cn(css.bare, css.tool, state === 'on' && css.live)} disabled={state === 'reading'} aria-pressed={state === 'on'}
      aria-label={state === 'on' ? 'Stop and write it down' : state === 'reading' ? 'Writing it down' : 'Speak'} title={state === 'on' ? 'Stop and write it down' : 'Speak'}
      onClick={() => (state === 'on' ? rec.current?.stop() : void begin())}>
      {state === 'on' ? <Square size={14} fill="currentColor" aria-hidden="true" /> : <MicIcon size={18} aria-hidden="true" className={state === 'reading' ? css.busy : undefined} />}
    </button>
  )
}
