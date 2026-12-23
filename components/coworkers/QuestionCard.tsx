'use client'

import { ArrowUp } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type JobFile, type Waiting } from './api'
import { Plain, useAct, useReady } from './bits'
import css from './coworkers.module.css'
import Preview from './Preview'

interface Choice { choice: string; means: string; best: boolean; show: string }
interface Asked { question: string; show: string; choices: Choice[] }
const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const words = (v: unknown): string => (typeof v === 'string' ? v : '')
/** Plain words, or the words with what follows from them. */
const choiceOf = (c: unknown): Choice => (typeof c === 'string' ? { choice: c, means: '', best: false, show: '' } : { choice: words(record(c).choice), means: words(record(c).means), best: record(c).best === true, show: words(record(c).show) })
const asked = (details: unknown): Asked[] => {
  const q = record(details).questions
  return Array.isArray(q) ? q.map(record).map((x) => ({ question: words(x.question), show: words(x.show), choices: Array.isArray(x.choices) ? x.choices.map(choiceOf).filter((c) => c.choice !== '') : [] })) : []
}

interface CardProps { card: Waiting; onDone: () => void }

/** A question with likely answers. One tap answers a single one. An answer never allows anything to be sent. */
export default function QuestionCard({ card, onDone, onFile }: CardProps & { onFile: (f: JobFile) => void }) {
  const questions = asked(card.details)
  const why = words(record(card.details).why)
  const [given, setGiven] = useState<string[]>(() => questions.map(() => ''))
  const { busy, error, act } = useAct(onDone)
  const ready = useReady()
  const one = questions.length === 1
  const off = busy || !ready
  const send = (answers: string[]) => void act(() => api('answer', { id: card.id, hash: card.hash, answers }))
  const put = (i: number, text: string) => setGiven((all) => all.map((x, k) => (k === i ? text : x)))
  const full = given.every((g) => g.trim() !== '')
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (full && !off) send(given) }}>
      {questions.map((q, i) => (
        <fieldset key={i} className={cn(i > 0 && 'mt-5')} disabled={off}>
          <legend className="font-semibold"><Plain text={q.question} /></legend>
          {i === 0 && why && <p className="mt-0.5 text-[13px] text-[color:var(--soft)]"><Plain text={why} /></p>}
          {q.show && <div className="mt-2.5"><Preview shows={card.shows} show={q.show} onFile={onFile} /></div>}
          {q.choices.length > 0 && (
            <div className="mt-3 flex flex-col gap-1.5">
              {q.choices.map(({ choice, means, best, show }) => (
                <div key={choice}>
                  {show && <div className="pb-1.5 pt-1"><Preview shows={card.shows} show={show} onFile={onFile} /></div>}
                  <button type="button" className={css.choice} aria-pressed={given[i] === choice} onClick={() => (one ? send([choice]) : put(i, choice))}>
                    <span className="min-w-0 flex-1 break-words"><Plain text={choice} />{means && <span className="block text-[13px] text-[color:var(--soft)]"><Plain text={means} /></span>}</span>{best && <span className="text-xs text-[color:var(--faint)]">Recommended</span>}
                  </button>
                </div>
              ))}
            </div>
          )}
          <span className={cn(css.answer, 'mt-2')}>
            <input aria-label={one ? 'Your own answer' : `Your own answer to question ${i + 1}`} placeholder={q.choices.length > 0 ? 'Or write your own answer' : 'Your answer'} maxLength={2000} value={q.choices.some((c) => c.choice === given[i]) ? '' : given[i]} onChange={(e) => put(i, e.target.value)} />
            {one && <button type="submit" className={css.send} disabled={!full} aria-label="Send this answer"><ArrowUp size={17} aria-hidden="true" /></button>}
          </span>
        </fieldset>
      ))}
      {!one && <button type="submit" className={cn(css.pill, css.solid, 'mt-4')} disabled={off || !full}>Answer</button>}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      <p className="mt-3 text-xs text-[color:var(--faint)]">This only answers the question. Sending or deleting still asks you first.</p>
    </form>
  )
}

/** Something only the person can do: sign in, type a code. They never type it here. */
export function HelpCard({ card, onDone }: CardProps) {
  const [text, setText] = useState('')
  const { busy, error, act } = useAct(onDone)
  const ready = useReady()
  const { what, where } = record(card.details)
  const send = (answer: 'done' | 'cannot') => void act(() => api('answer', { id: card.id, hash: card.hash, answers: text.trim() ? [answer, text.trim()] : [answer] }))
  return (
    <>
      <h2 className="whitespace-pre-wrap font-semibold"><Plain text={words(what)} /></h2>
      {words(where) && <p className="mt-1 break-words text-sm text-[color:var(--soft)]">Where: <Plain text={words(where)} /></p>}
      <span className={cn(css.answer, 'mt-3')}><input aria-label="Add a word (optional)" placeholder="Add a word, if needed" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></span>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={cn(css.pill, css.solid)} disabled={busy || !ready} onClick={() => send('done')}>I did it</button>
        <button type="button" className={css.pill} disabled={busy || !ready} onClick={() => send('cannot')}>I can&apos;t</button>
      </div>
      <p className="mt-3 text-xs text-[color:var(--faint)]">Never write a password or code here. Type it only on the page itself.</p>
    </>
  )
}
