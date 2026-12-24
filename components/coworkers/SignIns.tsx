'use client'

import { useState } from 'react'

import { api } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad, when } from './bits'

interface Data { possible: boolean; signIns: Array<{ site: string; since: string; until: string; lastUsed: string | null }> }

/** Websites a coworker's browser stays signed in to for this person. Never what is inside a sign-in, only where and how long. */
export default function SignIns() {
  const { data, busy, error, act } = useLoad<Data>('browser/sign-ins')
  const [note, setNote] = useState<string | null>(null)
  if (!data?.possible && !data?.signIns.length) return null
  const remove = (site: string) => act(async () => {
    const r = await api<{ browserClosed: boolean }>('browser/sign-ins/remove', { site })
    setNote(r.browserClosed ? `Removed. Coworkers are signed out of ${site}.` : 'Removed. A browser that is open now may stay signed in for a while.')
  })
  return (
    <section aria-label="Websites you are signed in to">
      <h3 className="font-medium">Websites you are signed in to</h3>
      <p className={`mt-1 ${SOFT}`}>For coworkers in their own browser, and only for your jobs.</p>
      {data.signIns.length === 0 && <p className="mt-3 text-sm text-[color:var(--soft)]">None yet. When you take over a browser and sign in, you can keep it for 30 days.</p>}
      <ul>
        {data.signIns.map((s) => (
          <li key={s.site} className={`${LINE} flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1`}>
            <span className="min-w-0 break-words"><Plain text={s.site} /><span className={`block ${SOFT}`}>Until {when(s.until)}{s.lastUsed ? `, last used ${when(s.lastUsed)}` : ', not used yet'}</span></span>
            <Small off={busy} label={`Remove the sign-in for ${s.site}`} onClick={() => void remove(s.site)}>Remove</Small>
          </li>
        ))}
      </ul>
      {note && <p role="status" className="mt-3 text-sm text-[color:var(--soft)]">{note}</p>}
      <Trouble words={error} />
    </section>
  )
}
