import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

import type { Waiting } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'

type To = NonNullable<Waiting['facts']>['to'][number]
const FROM = (t: To, own: boolean): string => ({
  person: own ? 'You typed this address.' : 'They typed this address.', colleague: 'A colleague.', contacts: 'From your contacts.', memory: 'From what coworkers remember.', mail: 'The address stood in an email.',
  page: `The address stood on ${t.fromWhat ?? 'a web page'}.`, file: `The address stood in ${t.fromWhat ?? 'a file'}.`, other: 'A tool gave this address.', nobody: 'Nobody gave this address. It may be made up.',
})[t.from]
const SAFE: ReadonlyArray<To['from']> = ['person', 'colleague', 'contacts']
const OTHER_LETTERS = 'letters from another alphabet'

const SHOW = 4
/** Plain facts, such as the day in words. Only a long list folds; what is odd stands above and never does. */
function Told({ lines }: { lines: readonly string[] }) {
  const line = (t: string, i: number) => <li key={i} className="break-words"><Plain text={t} /></li>
  return (
    <div className="mt-2 text-[13px] text-[color:var(--soft)]">
      <ul aria-label="Good to know" className="flex flex-col gap-0.5">{lines.slice(0, SHOW).map(line)}</ul>
      {lines.length > SHOW && <details><summary className={css.text}>{lines.length - SHOW} more</summary><ul className="flex flex-col gap-0.5">{lines.slice(SHOW).map(line)}</ul></details>}
    </div>
  )
}

/** What a person should know before a yes. Loud only when something is odd; a plain first email gets one quiet line. */
export default function Warnings({ card }: { card: Waiting }) {
  const f = card.facts
  const own = card.colleague === null
  const loud: ReactNode[] = []
  if (card.repeat) loud.push(<>This was already asked for, or may already have been done, in this job. Doing it again may do it twice.</>)
  if (card.samePerson) loud.push(<>Something was already prepared for, or sent to, the same person or on the same page in this job. Check that this is not the same thing again.</>)
  const why = card.fitWhy && <> <Plain text={card.fitWhy} /></>
  if (card.fit === 'no') loud.push(<>{own ? 'You' : 'They'} did not ask for this.{f?.after && <> It came up after reading <Plain text={f.after} />.</>}{why}</>)
  if (card.fit === 'unclear') loud.push(<>It is not clear that {own ? 'you' : 'they'} asked for this.{why}</>)
  if (card.fit === 'unchecked') loud.push(<>The usual second check could not run. Read this with extra care.</>)
  for (const t of f?.to ?? []) {
    if (t.like === OTHER_LETTERS) loud.push(<><b className="font-semibold"><Plain text={t.address} /></b> uses letters from another alphabet that only look the same.</>)
    else if (t.like) loud.push(<><b className="font-semibold"><Plain text={t.address} /></b> looks almost like <b className="font-semibold"><Plain text={t.like} /></b>. Check every letter.</>)
    else if (t.isNew && !SAFE.includes(t.from)) loud.push(<>First time to <b className="font-semibold"><Plain text={t.address} /></b>. {FROM(t, own)}</>)
  }
  if (card.nowhere.length > 0) loud.push(<>Not found in anything read: <b className="font-semibold"><Plain text={card.nowhere.join(', ')} /></b>. Check {card.nowhere.length === 1 ? 'it' : 'them'}.</>)
  for (const n of card.notes) if (n.kind === 'warn') loud.push(<Plain text={n.text} />)
  if (f?.secret) loud.push(<>This seems to hold a password, code, card or ID number.</>)
  const told = card.notes.filter((n) => n.kind === 'info')
  const quiet = (f?.to ?? []).filter((t) => t.isNew && !t.like && SAFE.includes(t.from))
  return (
    <>
      {loud.length > 0 && (
        <ul role="alert" aria-label="Check this first" className={css.warn}>
          {loud.map((l, i) => <li key={i} className="flex gap-2.5"><TriangleAlert size={16} aria-hidden="true" className="mt-[3px] shrink-0" /><span className="min-w-0 break-words">{l}</span></li>)}
        </ul>
      )}
      {quiet.length > 0 && <p className="mt-2 text-[13px] text-[color:var(--soft)]">{quiet.length === 1 ? <>First time to this address. {FROM(quiet[0]!, own)}</> : `First time to ${quiet.length} of these addresses.`}</p>}
      {told.length > 0 && <Told lines={told.map((n) => n.text)} />}
    </>
  )
}
