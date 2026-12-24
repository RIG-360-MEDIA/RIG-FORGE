'use client'

import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Job } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'

type Mark = Job['marks'][number]
const WHY: Array<[NonNullable<Mark['why']>, string]> = [['wrong', 'Something is wrong'], ['not-all', 'Not everything was done'], ['not-asked', 'Not what I asked'], ['unclear', 'Hard to follow'], ['slow', 'Took too long']]

interface ThumbsProps { jobId: string; messageId: string; mark: Mark | null; onChanged: () => void }

/** Was this answer good? After a thumb down it asks why, once. The coworker never sees it. */
export default function Thumbs({ jobId, messageId, mark, onChanged }: ThumbsProps) {
  const [asks, setAsks] = useState(false)
  const [why, setWhy] = useState<Mark['why']>(null)
  const [words, setWords] = useState('')
  const [thanks, setThanks] = useState(false)
  const { busy, error, act } = useAct(onChanged)
  const send = (good: boolean | null, more: { why?: Mark['why']; words?: string } = {}) => act(() => api(`jobs/${encodeURIComponent(jobId)}/mark`, { message: messageId, good, ...more }))
  const up = () => { setAsks(false); setThanks(false); void send(mark?.good === true ? null : true) }
  const down = () => {
    setThanks(false)
    if (mark?.good === false) { setAsks(false); void send(null); return }
    setWhy(null); setWords('')
    void send(false).then(setAsks)
  }
  return (
    <>
      <button type="button" className={cn(css.aloud, css.near)} aria-pressed={mark?.good === true} aria-label="Good answer" title="Good answer" disabled={busy} onClick={up}><ThumbsUp size={15} aria-hidden="true" /></button>
      <button type="button" className={cn(css.aloud, css.near)} aria-pressed={mark?.good === false} aria-label="Not a good answer" title="Not a good answer" disabled={busy} onClick={down}><ThumbsDown size={15} aria-hidden="true" /></button>
      {asks && (
        <form aria-label="What was not good?" className={cn(css.block, css.come, 'mt-2')} onSubmit={(e) => { e.preventDefault(); void send(false, { why, words: words.trim() }).then((ok) => { if (ok) { setAsks(false); setThanks(true) } }) }}>
          <p className="font-medium">What was not good?</p>
          <div className={cn(css.chips, 'mt-2')} role="group" aria-label="The reason">{WHY.map(([id, name]) => <button key={id} type="button" className={css.chip} aria-pressed={why === id} onClick={() => setWhy(why === id ? null : id)}>{name}</button>)}</div>
          <input aria-label="In your own words (optional)" placeholder="In your own words, if you like" maxLength={500} className={cn(css.field, 'mt-2.5')} value={words} onChange={(e) => setWords(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || (why === null && words.trim() === '')}>Save</button><button type="button" className={css.pill} onClick={() => setAsks(false)}>Close</button></div>
          <p className="mt-2.5 text-xs text-[color:var(--faint)]">This helps to make coworkers better. To have it put right, write a message.</p>
        </form>
      )}
      {thanks && <span role="status" className="ml-1 text-[13px] text-[color:var(--soft)]">Noted, thank you.</span>}
      {error && <p role="alert" className="pl-[15px] text-sm text-[color:var(--bad)]">{error}</p>}
    </>
  )
}
