'use client'

import { ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { AutodeskView } from '@/lib/coworkers/autodesk-sign-in'

import { api, explain, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'

type View = Sent<AutodeskView>

/** The person's own sign-in at Autodesk. `said`: how a sign-in went, after coming back. */
export default function Autodesk({ said }: { said?: string }) {
  const { data: v, busy, error, load, act } = useLoad<View>('autodesk')
  const [comments, setComments] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const waits = v?.state === 'finishing' || address !== null
  useEffect(() => {
    if (!waits) return
    const t = setInterval(() => void load().catch(() => {}), 3000)
    return () => clearInterval(t)
  }, [waits, load])
  useEffect(() => { if (v?.state === 'finishing') setAddress(null) }, [v?.state])
  // Where nobody can use it, it takes no room; an admin finds the switch under Tools.
  // When it is turned off every sign-in has ended; only the way back from Autodesk still gets its answer.
  if (!v || (!v.on && (!said || said === 'yes'))) return null
  if (!v.on) return <section aria-label="Autodesk"><h3 className="font-medium">Autodesk</h3><p role="status" className="mt-1 text-sm">{explain(said!)}</p></section>
  const begin = () => act(async () => setAddress((await api<{ address: string }>('autodesk', { what: 'begin', comments })).address))
  const connected = v.state === 'signed-in'
  return (
    <section aria-label="Autodesk">
      <h3 className="font-medium">Autodesk</h3>
      <p className={`mt-1 ${SOFT}`}>Project files and issues in Autodesk Construction Cloud (Forma), with your own sign-in and only for your jobs.</p>
      {/* A sign-in that failed is told below; here only what left no trace there. */}
      {said && said !== 'yes' && (v.state === 'none' || said === 'autodesk-wrong-answer') && <p role="status" className="mt-3 text-sm text-[color:var(--bad)]">{explain(said)}</p>}
      <div className="mt-3 flex flex-col items-start gap-3 text-sm" aria-live="polite">
        <p className={cn(v.state === 'failed' && 'text-[color:var(--bad)]')}>{v.words}{connected && v.since ? ` Since ${when(v.since)}.` : ''}</p>
        {connected && <p className="break-all">{v.account ? <>Autodesk account: <Plain text={v.account} /></> : 'Autodesk did not say which account this is. If you are not sure, disconnect and sign in again.'}</p>}
        {connected && <p className={SOFT}>{v.comments ? 'Coworkers can read. They can write a comment on an issue after your yes.' : 'Coworkers can only read.'} When it is not used for 15 days, Autodesk ends it.</p>}
        {v.said && <p className={SOFT}>Autodesk said: <Plain text={v.said} /></p>}
        {address ? (
          <>
            <a className={cn(css.pill, css.solid)} href={address} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(() => setAddress(null), 1000)}>Open Autodesk and sign in<ExternalLink size={15} aria-hidden="true" /></a>
            <p className={SOFT}>It opens developer.api.autodesk.com, the sign-in page of Autodesk itself.</p>
          </>
        ) : v.state !== 'finishing' && (
          <>
            {!(connected && v.comments) && <label className="flex items-center gap-2"><input type="checkbox" checked={comments} onChange={(e) => setComments(e.target.checked)} />Also let coworkers write comments on issues. Each one asks you first.</label>}
            <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {(!connected || (comments && !v.comments)) && <button type="button" className={css.pill} disabled={busy} onClick={() => void begin()}>{connected ? 'Sign in again with comments' : 'Connect Autodesk'}</button>}
              {connected && <Small off={busy} label="Disconnect Autodesk" sure="Disconnect Autodesk? Your coworkers can no longer use it." onClick={() => void act(() => api('autodesk', { what: 'out' }))}>Disconnect</Small>}
            </span>
          </>
        )}
      </div>
      <Trouble words={error} />
    </section>
  )
}

/** The switch of the company, among the tools an admin looks after. */
export function AutodeskSwitch() {
  const { data: v, busy, error, act } = useLoad<View>('autodesk')
  if (!v?.admin) return null
  const turn = (on: boolean) => void act(() => api('autodesk', { what: 'turn', on }))
  return (
    <section aria-label="Autodesk for the company" className="mb-8">
      <h3 className="font-medium">Autodesk</h3>
      <p className={`mt-1 ${SOFT}`}>Lets each person connect their own Autodesk Construction Cloud (Forma). Coworkers then see only what that person sees there.</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {!v.setUp && <p>Not set up yet. Whoever runs Forge has to register it at Autodesk first.</p>}
        {v.setUp && <p>{v.on ? 'On. People connect it under Settings, Devices.' : 'Off. Nobody can use it.'}</p>}
        {v.on ? <Small off={busy} label="Turn off Autodesk" sure="Turn off Autodesk? Everybody in the company is signed out there and has to connect again later." onClick={() => turn(false)}>Turn off</Small>
          : v.setUp && <button type="button" className={css.pill} disabled={busy} onClick={() => turn(true)}>Turn on</button>}
      </div>
      {v.on && <p className={`mt-2 ${SOFT}`}>Projects missing? The Autodesk admin of that account must let Forge in once: Hub Admin, Custom Integrations, Add custom integration.</p>}
      <Trouble words={error} />
    </section>
  )
}
