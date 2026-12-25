'use client'

import { Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState } from 'react'

import css from './coworkers.module.css'

/** Only voices that work inside this computer: others send the words to an outside company. */
export const voiceFor = (text: string): SpeechSynthesisVoice | null => {
  const lang = /\p{Script=Devanagari}/u.test(text) ? 'hi' : 'en'
  const own = speechSynthesis.getVoices().filter((v) => v.localService && v.lang.toLowerCase().startsWith(lang))
  return own.find((v) => v.lang === 'en-IN') ?? own[0] ?? null
}

export default function ReadAloud({ text }: { text: string }) {
  const [can, setCan] = useState(false)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const look = () => setCan(voiceFor(text) !== null)
    look()
    speechSynthesis.addEventListener('voiceschanged', look)
    return () => speechSynthesis.removeEventListener('voiceschanged', look)
  }, [text])
  useEffect(() => () => { if (on) speechSynthesis.cancel() }, [on])
  if (!can) return null
  const press = () => {
    speechSynthesis.cancel()
    if (on) return setOn(false)
    const u = new SpeechSynthesisUtterance(text)
    u.voice = voiceFor(text)
    u.lang = u.voice?.lang ?? ''
    u.onend = u.onerror = () => setOn(false)
    speechSynthesis.speak(u)
    setOn(true)
  }
  return <button type="button" className={css.aloud} aria-label={on ? 'Stop reading' : 'Read aloud'} title={on ? 'Stop reading' : 'Read aloud'} onClick={press}>{on ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}</button>
}
