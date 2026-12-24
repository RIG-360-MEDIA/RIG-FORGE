import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { BoardLine, BoardView } from '@/lib/coworkers/board-view'

import { api, type Choices, type Sent } from './api'
import { LINE, Plain, SOFT, Trouble, useLoad } from './bits'
import BoardCard, { CardForm } from './BoardCard'
import BoardMake from './BoardMake'
import css from './coworkers.module.css'

const STATE: Record<BoardLine['state'], string> = { proposed: 'Waits for your start', on: 'At work', paused: 'Paused', ready: 'All cards are done', done: 'Finished', stopped: 'Stopped' }
const AGAIN_MS = 8000

function Board({ id, coworkers, onJob, onBack }: { id: string; coworkers: Choices['coworkers']; onJob: (id: string) => void; onBack: () => void }) {
  const { data: b, busy, error, load, act } = useLoad<Sent<BoardView>>(`boards?id=${encodeURIComponent(id)}`)
  const [adding, setAdding] = useState(false)
  // A form that is open must not lose its words, so only the answers are taken, never the form.
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void load().catch(() => {}) }, AGAIN_MS); return () => clearInterval(t) }, [load])
  const go = (what: string, more: Record<string, unknown> = {}) => act(() => api('boards', { what, id, ...more }))
  if (!b) return <>{error ? <Trouble words={error} /> : <p role="status" className="mt-4 text-[color:var(--soft)]">Opening</p>}<button type="button" className={cn(css.pill, 'mt-4')} onClick={onBack}>All big work</button></>
  const over = b.state === 'done' || b.state === 'stopped'
  const cards = b.cards.filter((c) => c.state !== 'dropped')
  const done = cards.filter((c) => c.state === 'done').length
  return (
    <>
      <button type="button" className={cn(css.text, 'text-sm')} onClick={onBack}>All big work</button>
      <h2 className="mt-1 whitespace-pre-wrap break-words text-[1.6rem] font-medium leading-tight tracking-tight"><Plain text={b.goal} /></h2>
      {b.doneWhen && <p className="mt-1 text-sm text-[color:var(--soft)]">Finished when: <Plain text={b.doneWhen} /></p>}
      <p className="mt-1 text-sm text-[color:var(--soft)]">{STATE[b.state]} · {done} of {cards.length} done{b.state === 'on' && ` · ${b.startedToday} of at most ${b.perDay} started today`}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(b.state === 'proposed' || b.state === 'paused') && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void go('start')}>{b.state === 'proposed' ? 'Start' : 'Go on'}</button>}
        {b.state === 'ready' && <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void go('finish')}>Yes, it is finished</button>}
        {b.state === 'on' && <button type="button" className={css.pill} disabled={busy} onClick={() => void go('pause')}>Pause</button>}
        {!over && <button type="button" className={css.pill} disabled={busy} onClick={() => { if (window.confirm('Stop all of this work for good? What is done stays.')) void go('stop') }}>Stop for good</button>}
        {!over && <label className="flex items-center gap-2 text-sm text-[color:var(--soft)]">At most<select aria-label="Cards a day" className={css.chip} value={b.perDay} disabled={busy} onChange={(e) => void go('pace', { perDay: Number(e.target.value) })}>{[...new Set([1, 2, 3, 5, 10, 20, 50, b.perDay])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}</select>a day</label>}
      </div>
      {b.state === 'proposed' && <p className={cn(SOFT, 'mt-3')}>Each card becomes a job of its own, one after the other. You look at each result before the next one builds on it.</p>}
      <Trouble words={error} />
      <ol aria-label="The cards" className="mt-3">
        {cards.map((c, i) => <BoardCard key={c.no} card={c} all={cards} place={i + 1} over={over} busy={busy} coworkers={coworkers} onGo={go} onJob={onJob} />)}
      </ol>
      {!over && (adding
        ? <CardForm all={cards} coworkers={coworkers} busy={busy} onSave={async (card) => { if (await go('add', { card })) setAdding(false) }} onCancel={() => setAdding(false)} />
        : <button type="button" className={cn(css.pill, 'mt-4')} onClick={() => setAdding(true)}>Add a card</button>)}
    </>
  )
}

function counted(b: Sent<BoardLine>): string {
  return [STATE[b.state], `${b.done} of ${b.cards} done`, b.toCheck > 0 && `${b.toCheck} to look at`, b.stuck > 0 && `${b.stuck} stuck`].filter(Boolean).join(' · ')
}

/** Big work laid out as cards, one job for each. The person looks at every result. */
export default function Boards({ first, choices, onJob }: { first?: string; choices: Choices; onJob: (id: string) => void }) {
  const [id, setId] = useState<string | null>(first ?? null)
  const [make, setMake] = useState(false)
  const { data, error, load } = useLoad<{ boards: Sent<BoardLine>[] }>('boards')
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      {id !== null ? <Board key={id} id={id} coworkers={choices.coworkers} onJob={onJob} onBack={() => { setId(null); void load().catch(() => {}) }} /> : (
        <>
          <h2 className="text-[1.6rem] font-medium tracking-tight">Big work</h2>
          <p className="mt-2 text-sm text-[color:var(--soft)]">Work that is too big for one job, cut into parts. Each part becomes a job, and you look at every result. You can also ask a coworker: &ldquo;Lay this out as a board&rdquo;.</p>
          {make ? <BoardMake choices={choices} onMade={(made) => { setMake(false); setId(made) }} onCancel={() => setMake(false)} /> : <button type="button" className={cn(css.pill, css.solid, 'mt-5')} disabled={choices.models.length === 0} onClick={() => setMake(true)}>Lay out big work</button>}
          <Trouble words={error} />
          <ul className="mt-3">{data?.boards.map((b) => <li key={b.id} className={LINE}><button type="button" className="block w-full text-left" onClick={() => setId(b.id)}><span className="block break-words font-semibold"><Plain text={b.goal} /></span><span className={cn('block text-sm', b.toCheck + b.stuck > 0 ? 'font-medium' : 'text-[color:var(--soft)]')}>{counted(b)}</span></button></li>)}</ul>
          {data?.boards.length === 0 && !make && <p className="mt-4 text-[color:var(--soft)]">Nothing here yet.</p>}
        </>
      )}
    </div>
  )
}
