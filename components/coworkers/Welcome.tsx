'use client'

import { Check } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { addDevice, api, type Choices } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'
import GetAddOn from './GetAddOn'

/** Reads only: nothing can be sent, changed or deleted by it. */
const SAFE_JOB = 'Which projects of mine can you see, and what is due next? Only look, change nothing.'
const LOOK_AGAIN_MS = 3000

function Step({ no, done, name, more, under, children }: { no: number; done: boolean; name: string; more: string; under: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className={css.tick} data-state={done ? 'done' : 'number'} aria-hidden="true">{done ? <Check size={13} strokeWidth={3} /> : no}</span>
      <span className="min-w-0 flex-1"><span className={cn('block', done && 'text-[color:var(--soft)]')}>{name}{done && <span className="sr-only"> (done)</span>}</span>{!done && <span className="block text-[13px] text-[color:var(--soft)]">{more}</span>}{!done && under}</span>
      {!done && children}
    </li>
  )
}

/** The first visit, three steps. Each one ticks itself when it is really done, and all of it can be put away. */
export default function Welcome({ welcome, onTry, onChanged }: { welcome: NonNullable<Choices['welcome']>; onTry: (words: string) => void; onChanged: () => void }) {
  const [code, setCode] = useState<string | null>(null)
  const { busy, error, act } = useAct(onChanged)
  // While a code stands here, the add-on may use it at any moment.
  useEffect(() => {
    if (code === null) return
    const timer = setInterval(() => { if (!document.hidden) onChanged() }, LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [code, onChanged])
  const steps = [
    ...(welcome.computer === null ? [] : [{ id: 'pc', done: welcome.computer, name: 'Join your PC', more: 'So a coworker can fill in forms in your own Chrome, while you watch.', act: 'Get a code', go: () => void act(async () => setCode((await api<{ code: string }>('computers/begin', {})).code)) }]),
    { id: 'passkey', done: welcome.passkey, name: 'Add your fingerprint, face or PIN', more: 'Sending and deleting ask for it, so nobody else can say yes for you.', act: 'Add', go: () => void act(addDevice) },
    { id: 'job', done: welcome.job, name: 'Try one safe job', more: 'It only looks. Nothing is sent or changed.', act: 'Try it', go: () => onTry(SAFE_JOB) },
  ]
  return (
    <section aria-label="Your first visit" className={cn(css.block, css.come, 'mx-auto text-left')}>
      <p className="font-semibold">{steps.length === 3 ? 'Three' : 'Two'} things to begin with</p>
      <ol className="mt-3 flex flex-col gap-3.5">{steps.map((s, i) => <Step key={s.id} no={i + 1} done={s.done} name={s.name} more={s.more} under={s.id === 'pc' && <><GetAddOn />{code && <span role="status" className="mt-2 block text-sm">Type this code in the Forge add-on in Chrome within five minutes:<strong className="mt-1 block select-all text-xl tracking-[0.08em]">{code}</strong></span>}</>}><button type="button" className={css.pill} disabled={busy} onClick={s.go}>{s.act}</button></Step>)}</ol>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      <p className="mt-3"><button type="button" className={cn(css.text, 'text-[13px]')} disabled={busy} onClick={() => void act(() => api('welcome', {}))}>Not now</button></p>
    </section>
  )
}
