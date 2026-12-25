'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { MICROSOFT_WORDS, PARTS, type MicrosoftPart } from '@/lib/coworkers/microsoft-parts'
import type { MicrosoftView } from '@/lib/coworkers/microsoft-signin'

import { api, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'
import { REASONS } from './reasons'

type View = Sent<MicrosoftView>
const NAMES: Record<MicrosoftPart, [string, string]> = {
  files: ['Files', 'Find, read, save and change files in OneDrive and SharePoint. Nothing is deleted.'],
  mail: ['Outlook mail', 'Search, read, draft, send and sort. While this is on, coworkers use Outlook for your mail, not Gmail.'],
  calendar: ['Outlook calendar', 'See, add, move and cancel events. While this is on, coworkers use Outlook for your calendar, not Google.'],
}
const wordsFor = (why: string): string => MICROSOFT_WORDS[why] ?? REASONS[why] ?? 'The sign-in did not work. Begin again.'
const same = (a: readonly string[], b: readonly string[]): boolean => PARTS.every((p) => a.includes(p) === b.includes(p))

/** One person's own sign-in to Microsoft 365: which account, for which parts, and the way out again. */
export default function Microsoft({ said }: { said?: string }) {
  const { data, busy, error, act, load } = useLoad<View>('microsoft')
  const finishing = data?.state === 'finishing'
  useEffect(() => { if (!finishing) return; const t = setInterval(() => void load().catch(() => {}), 2000); return () => clearInterval(t) }, [finishing, load])
  if (!data) return error ? <Trouble words={error} /> : null
  return (
    <section aria-label="Microsoft 365">
      <h3 className="font-medium">Microsoft 365</h3>
      <p className={`mt-1 ${SOFT}`}>For your own coworkers only. Nobody else in the company can use your sign-in.</p>
      <Now view={data} said={said} />
      {data.setUp && !data.on && data.state === 'again' && (
        <div className="mt-3">
          <p className={SOFT}>You had chosen Microsoft before. Mail and calendar do not go through Google unless you say so.</p>
          <span className="mt-3 block"><Stop busy={busy} act={act} /></span>
        </div>
      )}
      {data.setUp && data.on && !finishing && <Parts key={`${data.state} ${data.parts.join()} ${data.granted.join()}`} view={data} busy={busy} act={act} />}
      <Trouble words={error} />
    </section>
  )
}

function Now({ view: v, said }: { view: View; said?: string }) {
  const failed = said && said !== 'yes' ? said : v.why
  if (!v.setUp) return <p className="mt-3 text-sm">{MICROSOFT_WORDS['microsoft-not-set-up']}</p>
  if (!v.on) return <p className="mt-3 text-sm">{MICROSOFT_WORDS['microsoft-off']}{v.isAdmin && ' You can do that under Settings, Tools.'}</p>
  if (v.state === 'finishing') return <p role="status" className="mt-3 text-sm">Almost done…</p>
  return (
    <>
      {v.state === 'in' && <p role="status" className="mt-3 text-sm">Signed in{v.account && <> as <Plain text={v.account} /></>}{v.since && <span className="text-[color:var(--soft)]">, since {when(v.since)}</span>}.</p>}
      {failed && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{wordsFor(failed)}</p>}
    </>
  )
}

/** The way back to Google, which nobody but the person themselves takes. */
const Stop = ({ busy, act }: { busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) => (
  <Small off={busy} sure="Stop using Microsoft? What was turned on here is no longer used, and mail and calendar work with Google again if that is connected." onClick={() => void act(() => api('microsoft', { what: 'out' }))}>Stop using Microsoft</Small>
)

function Parts({ view: v, busy, act }: { view: View; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [parts, setParts] = useState<MicrosoftPart[]>(v.parts)
  const signedIn = v.state === 'in'
  // What Microsoft agreed to already needs no second visit there.
  const here = signedIn && parts.every((p) => v.granted.includes(p))
  const go = () => act(async () => {
    const r = await api<{ address: string | null }>('microsoft', { what: here ? 'choose' : 'begin', parts })
    if (r.address) window.location.assign(r.address)
  })
  const button = here ? 'Save' : signedIn ? 'Go on to Microsoft' : v.state === 'again' ? 'Sign in again' : 'Sign in to Microsoft'
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go() }}>
      <ul className="mt-2">
        {PARTS.map((p) => (
          <li key={p} className={`${LINE} flex items-start gap-3`}>
            <span className="min-w-0 flex-1"><span id={`microsoft-${p}`} className="text-sm font-medium">{NAMES[p][0]}</span><span className={`block ${SOFT}`}>{NAMES[p][1]}</span></span>
            <input type="checkbox" role="switch" aria-labelledby={`microsoft-${p}`} className={css.switch} checked={parts.includes(p)} disabled={busy} onChange={(e) => setParts(e.target.checked ? [...parts, p] : parts.filter((x) => x !== p))} />
          </li>
        ))}
      </ul>
      <span className="mt-4 flex flex-wrap items-center gap-4">
        {(!signedIn || !same(parts, v.parts)) && <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || parts.length === 0}>{button}</button>}
        {v.state === 'again' && <Stop busy={busy} act={act} />}
        {signedIn && <Small off={busy} sure="Sign out of Microsoft? Coworkers can no longer use it, and what still waits for your yes there will not be done. From then on mail and calendar go through Google, if that is connected." onClick={() => void act(() => api('microsoft', { what: 'out' }))}>Sign out</Small>}
      </span>
      {!here && <p className={`mt-3 ${SOFT}`}>Microsoft asks you itself, on its own page. Forge asks only for the parts you turned on, and never sees your password.</p>}
    </form>
  )
}

/** The switch of the whole firm. Only admins see this. */
export function MicrosoftForFirm() {
  const { data, busy, error, act } = useLoad<View>('microsoft')
  if (!data) return error ? <Trouble words={error} /> : null
  const turn = (on: boolean) => {
    if (!on && data.people && !window.confirm(`Turn Microsoft off? ${data.people === 1 ? 'One person is' : `${data.people} people are`} signed out at once.`)) return
    void act(() => api('microsoft/firm', { on }))
  }
  return (
    <section aria-label="Microsoft 365 for the company">
      <div className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <h3 id="microsoft-firm" className="font-medium">Microsoft 365</h3>
          <p className={`mt-1 ${SOFT}`}>{data.setUp ? 'When this is on, each person can sign in with their own work account: OneDrive and SharePoint files, Outlook mail and calendar.' : MICROSOFT_WORDS['microsoft-not-set-up']}</p>
          {data.setUp && data.on && <p className={`mt-1 ${SOFT}`}>{data.people === 1 ? 'One person is' : `${data.people ?? 0} people are`} signed in. Each one signs in under Settings, Devices.</p>}
        </span>
        <input type="checkbox" role="switch" aria-labelledby="microsoft-firm" className={css.switch} checked={data.on} disabled={busy || (!data.setUp && !data.on)} onChange={(e) => turn(e.target.checked)} />
      </div>
      <Trouble words={error} />
    </section>
  )
}
