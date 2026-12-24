'use client'

import type { Awaited as Answer } from '@/lib/coworkers/reply-watch'

import { api, type Sent } from './api'
import { LINE, Plain, SOFT, Small, Trouble, useLoad, useShowOnce, when } from './bits'
import css from './coworkers.module.css'

type Row = Sent<Answer>
const HINT = { approved: 'reads like a yes', declined: 'reads like a no', unclear: 'not clear' } as const
const REST: Record<string, string> = { 'closed-for-you': 'An admin has closed this for you, so nobody looks for these answers now.', 'switched-off': 'An admin has turned this off, so nobody looks for these answers now.' }

/** Answers by email a coworker waits for. The sentence itself stands there; what it may mean is only a hint. */
export default function Awaited({ first, onJob }: { first?: string; onJob: (id: string) => void }) {
  const { data, busy, error, act } = useLoad<{ answers: Row[]; why: string | null }>('awaited')
  useShowOnce(first, data !== null)
  const line = (a: Row) => (
    <li key={a.id} id={`at-${a.id}`} className={LINE}>
      <h3 className="break-words font-semibold"><Plain text={a.name} />: <Plain text={a.about} /></h3>
      <p className="break-all text-[13px] text-[color:var(--soft)]"><Plain text={a.address} />{a.until && ` · until ${when(a.until)}`}</p>
      {a.sentence && <blockquote className="my-2 break-words text-[17px] leading-snug">“<Plain text={a.sentence} />”</blockquote>}
      <p className="text-sm">
        {a.state === 'came' ? `Answered${a.cameAt ? ` ${when(a.cameAt)}` : ''}${a.hint ? `, ${HINT[a.hint]}` : ''}. Please read it yourself.` : a.sentence ? 'An answer came, but it is not clear. Forge goes on waiting.' : a.late ? (data?.why ? 'The day has passed. Forge could not look.' : 'The day has passed and no answer was seen. Nothing was sent.') : a.state === 'over' ? 'No longer waiting.' : 'Waiting for the answer.'}
      </p>
      {a.doubt && <p className={css.warn}>An email in this name came {when(a.doubt)}, but Google could not confirm who sent it. It did not count.</p>}
      <span className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
        {a.nudge ? <Small onClick={() => onJob(a.nudge!)}>Open the reminder</Small> : a.late && a.state !== 'came' && <Small off={busy} onClick={() => void act(async () => onJob((await api<{ id: string }>('awaited', { nudge: a.id })).id))}>Write a reminder</Small>}
        {a.state === 'waiting' && <Small off={busy} onClick={() => void act(() => api('awaited', { stop: a.id }))}>Stop waiting</Small>}
      </span>
    </li>
  )
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">Say to a coworker: “Tell me when Ravi answers about the drawings.”</p>
      {data?.why && <p role="status" className={css.warn}>{REST[data.why] ?? 'Nobody looks for these answers now.'}</p>}
      <Trouble words={error} />
      <ul className="mt-2 flex flex-col">{data?.answers.map(line)}</ul>
      {data?.answers.length === 0 && <p className={`mt-4 ${SOFT}`}>No answer is waited for.</p>}
    </>
  )
}
