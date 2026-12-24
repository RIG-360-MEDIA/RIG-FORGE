import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { LineChange } from '@/lib/coworkers/skill-check'

import { api, ApiError, type Choices } from './api'
import { Plain, Trouble, useLoad } from './bits'
import Changed from './Changed'
import css from './coworkers.module.css'
import Face from './Face'
import { BUTTONS, KINDS, list, named, type Offer, STARTS, text, yesWords } from './offerWords'
import type { Opened } from './links'

interface Data { offers: Offer[]; quiet: Array<{ kind: Offer['kind']; why: string; since: string }> }
const SHOWN = 2

/** What the card is about, where the title is not enough. */
function About({ o }: { o: Offer }) {
  const fresh = list(o, 'newAddresses').map(String)
  return (
    <>
      {o.kind === 'work' && text(o, 'task') && <p className="mt-2 whitespace-pre-wrap break-words text-sm"><Plain text={text(o, 'task')} /></p>}
      {o.sourceLine && <p className="mt-2 break-words text-[13px] text-[color:var(--soft)]">Found in: <Plain text={o.sourceLine} /></p>}
      {o.kind === 'skill-change' && text(o, 'skill') && <p className="mt-2 text-[13px] text-[color:var(--soft)]">Skill: <Plain text={text(o, 'skill')} /></p>}
      {o.kind === 'skill-unused' && <ul aria-label="These skills" className="mt-2 list-disc pl-5 text-sm">{list(o, 'skills').map((s, i) => <li key={i}><Plain text={named(s)} /></li>)}</ul>}
      {o.kind === 'repeat' && <p className="mt-2 break-words text-sm"><Plain text={text(o, 'goal')} />{text(o, 'time') && <span className="text-[color:var(--soft)]"> · {text(o, 'time')}</span>}</p>}
      {o.kind === 'wording' && <Changed lines={list(o, 'changed') as LineChange[]} />}
      {fresh.length > 0 && <div className={css.warn}><p className="font-medium">New addresses in it. Check them:</p>{fresh.map((a) => <p key={a} className="break-all"><Plain text={a} /></p>)}</div>}
      {o.fromOutside && <p className="mt-2 text-[13px] text-[color:var(--soft)]">This comes from a website, a file or an email. Read it with care.</p>}
    </>
  )
}

/** Cards Forge puts before the person: work it found, things worth keeping. Nothing happens without a press. */
export default function Offers({ projects, nameOf, onGo }: { projects: Choices['projects']; nameOf: (id: string) => string; onGo: (to: Opened) => void }) {
  const { data, busy, error, act } = useLoad<Data>('offers')
  const [all, setAll] = useState(false)
  /** The task needs a project first. */
  const [place, setPlace] = useState<{ id: string; project: string } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** The card that was pressed last: a refusal stands in it, not under all the others. */
  const [pressed, setPressed] = useState('')
  const no = (o: Offer) => { setPressed(o.id); void act(() => api('offers', { what: 'no', id: o.id })) }
  const yes = (o: Offer, more: { how?: 'task'; projectId?: string } = {}) => void act(async () => {
    setPressed(o.id)
    setSaid(null)
    let r: { id: string | null }
    try { r = await api<{ id: string | null }>('offers', { what: 'yes', id: o.id, ...more }) } catch (e) {
      if (!(e instanceof ApiError) || e.why !== 'choose-a-project') throw e
      return setPlace({ id: o.id, project: projects[0]?.id ?? '' })
    }
    setPlace(null)
    if (r.id && STARTS.includes(o.kind)) return onGo({ view: null, job: r.id })
    if (r.id && (o.kind === 'repeat' || o.kind === 'wording')) return onGo({ view: 'repeats', job: null, id: r.id })
    setSaid(more.how === 'task' ? 'The task is made.' : o.kind === 'own-word' ? 'You will be reminded.' : 'Done.')
  })
  const cards = data?.offers ?? []
  if (cards.length === 0) return <>{said && <p role="status" className="text-center text-sm text-[color:var(--soft)]">{said}</p>}<Trouble words={data ? error : null} /></>
  return (
    <section aria-label="Suggestions" className="mx-auto flex w-full max-w-[34rem] flex-col gap-3">
      {said && <p role="status" className="text-sm text-[color:var(--soft)]">{said}</p>}
      {(all ? cards : cards.slice(0, SHOWN)).map((o) => (
        <article key={o.id} aria-label={o.title} className={cn(css.card, css.come)}>
          <div className="flex items-start gap-3">
            {o.coworkerId && <Face id={o.coworkerId} size={28} />}
            <div className="min-w-0 flex-1"><h3 className="break-words font-semibold"><Plain text={o.title} /></h3><p className="break-words text-sm text-[color:var(--soft)]"><Plain text={o.why} />{o.coworkerId && ` · ${nameOf(o.coworkerId)}`}</p><About o={o} /></div>
          </div>
          {place?.id === o.id && (projects.length === 0 ? <p className="mt-3 text-sm">You are on no project, so no task can be made.</p> : <label className={cn(css.label, 'mt-3')}>In which project?<select className={css.field} value={place.project} onChange={(e) => setPlace({ ...place, project: e.target.value })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}
          <span className="mt-3.5 flex flex-wrap items-center gap-2">
            {o.kind === 'own-word' && <button type="button" className={cn(css.pill, css.solid)} disabled={busy || (place?.id === o.id && !place.project)} onClick={() => yes(o, { how: 'task', ...(place?.id === o.id ? { projectId: place.project } : {}) })}>Make a task</button>}
            <button type="button" className={cn(css.pill, o.kind !== 'own-word' && css.solid)} disabled={busy} onClick={() => yes(o)}>{yesWords(o)}</button>
            <button type="button" className={css.pill} disabled={busy} onClick={() => no(o)}>{BUTTONS[o.kind][1]}</button>
            {o.kind === 'book' && typeof o.body.bookId === 'string' && <button type="button" className={cn(css.text, 'ml-1 text-sm')} onClick={() => onGo({ view: 'knows', job: null, tab: 'books', id: o.body.bookId as string })}>See what was learned</button>}
            {o.jobId && o.kind !== 'book' && <button type="button" className={cn(css.text, 'ml-1 text-sm')} onClick={() => onGo({ view: null, job: o.jobId })}>Open the job</button>}
          </span>
          {pressed === o.id && <Trouble words={error} />}
        </article>
      ))}
      {!cards.some((o) => o.id === pressed) && <Trouble words={error} />}
      {cards.length > SHOWN && <button type="button" className={cn(css.text, 'self-center text-sm')} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${cards.length - SHOWN} more`}</button>}
    </section>
  )
}

/** Kinds of cards that stopped coming, because the person never wanted them. */
export function QuietOffers() {
  const { data, busy, error, act } = useLoad<Data>('offers')
  if (!data || data.quiet.length === 0) return <Trouble words={error} />
  return (
    <section aria-label="Suggestions you no longer get" className="mt-8">
      <h3 className="font-semibold">Suggestions you no longer get</h3>
      <p className="text-[13px] text-[color:var(--soft)]">You did not want them, so Forge stopped.</p>
      <ul>{data.quiet.map((k) => <li key={k.kind} className="flex items-center justify-between gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0">{KINDS[k.kind]}</span><button type="button" className={css.pill} aria-label={`Show again: ${KINDS[k.kind]}`} disabled={busy} onClick={() => void act(() => api('offers', { what: 'turn', kind: k.kind, on: true }))}>Show again</button></li>)}</ul>
      <Trouble words={error} />
    </section>
  )
}
