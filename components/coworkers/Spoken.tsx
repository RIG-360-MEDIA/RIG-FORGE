import { AudioLines } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { LiveTalk, OpenQuestion, TalkState } from '@/lib/coworkers/live-talk'

import { api, type Job } from './api'
import { askedLines, recordOf, wordsOf } from './asked'
import css from './coworkers.module.css'
import Face from './Face'
import { beginTalk, type Ends } from './micTalk'

const STATE: Record<TalkState, string> = { off: '', listening: 'Listening', hearing: 'Hears you', writing: 'Writing it down', thinking: 'Thinking', speaking: 'Speaking' }
/** What the coworker itself said last, never a question or words beside a step. */
const lastOf = (job: Job) => job.messages.findLast((m) => m.role === 'coworker' && !m.id.includes(':'))

/** The first card that waits: what is read aloud for it. Only a question can be answered by voice. */
function waitsFor(job: Job): { id: string; ask: OpenQuestion | null; tell: string } | null {
  const w = job.waiting[0]
  if (!w) return null
  const asks = w.kind === 'question' ? askedLines(w.details).map((x) => ({ question: x.question, choices: x.choices.map((c) => c.choice) })) : []
  return { id: w.id, ask: asks.length > 0 ? { id: w.id, asks } : null, tell: w.kind === 'help' ? `${wordsOf(recordOf(w.details).what)}\nPlease press on your screen when you did it.` : 'Something waits for your yes. It is on your screen.' }
}

/** A spoken talk. A spoken yes allows nothing: the card comes to the front, and the person presses. */
export default function Spoken({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const [state, setState] = useState<TalkState>('off')
  const [problem, setProblem] = useState<string | null>(null)
  const on = useRef<{ talk: LiveTalk<Blob>; end: Ends } | null>(null)
  const gone = useRef(false)
  const card = useRef<string | null>(null)
  card.current = job.waiting.find((w) => w.kind === 'yes')?.id ?? null
  const waits = waitsFor(job)
  const waiting = useRef(waits)
  waiting.current = waits
  const hash = useRef('')
  hash.current = job.waiting[0]?.hash ?? ''
  const last = lastOf(job)
  const heard = useRef(last?.id)
  useEffect(() => { gone.current = false; return () => { gone.current = true; on.current?.end(); on.current = null } }, [])
  // A new answer is read aloud, with exactly the text that is stored.
  useEffect(() => {
    if (last && last.id !== heard.current) on.current?.talk.answer(last.text)
    heard.current = last?.id
  }, [last])
  // A card that opens is read after the answer it came with.
  const read = () => { const w = waiting.current; if (w?.ask) on.current?.talk.question(w.ask); else if (w) on.current?.talk.tell(w.tell) }
  useEffect(read, [waits?.id])
  const begin = async () => {
    setProblem(null)
    const made = await beginTalk({
      say: async (text, heardTo) => { await api(`jobs/${encodeURIComponent(job.id)}/say`, { text, files: [], ...(heardTo === null ? {} : { heardTo }) }); onChanged() },
      answer: async (id, answers) => { await api('answer', { id, hash: hash.current, answers }); onChanged() },
      cardWaits: () => card.current !== null,
      question: () => waiting.current?.ask ?? null,
      // Once it hears the person again, what went wrong before is over.
      show: { state: (s) => { if (s === 'hearing') setProblem(null); setState(s) }, problem: setProblem, card: () => { const c = document.getElementById(`card-${card.current}`); c?.scrollIntoView({ block: 'center' }); c?.focus({ preventScroll: true }) } },
    }).catch(() => null)
    if (!made) return setProblem('The microphone is not allowed. Allow it for this site in your browser.')
    if (gone.current) return made.end()
    on.current = made
    read()
  }
  const end = () => { on.current?.end(); on.current = null; setState('off') }
  return (
    <>
      {state === 'off'
        ? <button type="button" className={css.toggle} onClick={() => void begin()}><AudioLines size={16} aria-hidden="true" />Talk</button>
        : <span className={cn(css.limit, 'w-full')} role="group" aria-label="Spoken talk"><Face id={job.coworkerId} size={34} busy={state === 'speaking' || state === 'thinking'} /><span role="status" className="flex-1 text-sm font-medium">{STATE[state]}</span><button type="button" className={cn(css.pill, css.solid)} onClick={end}>End</button></span>}
      {problem && <p role="alert" className="text-[13px] text-[color:var(--bad)]">{problem}</p>}
    </>
  )
}
