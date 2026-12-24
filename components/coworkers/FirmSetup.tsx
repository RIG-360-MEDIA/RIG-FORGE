'use client'

import Link from 'next/link'
import { useState } from 'react'

import type { SetupLine, SetupView } from '@/lib/coworkers/firm-setup'

import css from './admin.module.css'
import { ask, count, Opening, Problem, Quiet, useDo, useLoad } from './admin-bits'
import { addDevice } from './api'

const SIGN: Record<SetupLine['state'], [string, string]> = { ready: ['✓', 'Ready'], missing: ['!', 'Missing'], try: ['?', 'Not tried yet'], free: ['', 'Not needed to begin'] }
/** `onPlace` opens a place on this page. Without it the button leads there by its address. */
interface SetupProps { onPlace?: (to: string) => boolean }

/** What a company has to do before coworkers work well. Nothing is ticked off here: each line looks for itself. */
export default function FirmSetup({ onPlace }: SetupProps) {
  const [checking, setChecking] = useState<string | null>(null)
  const { data, error, load } = useLoad<SetupView>('setup', checking ? 3000 : 0)
  const { busy, error: failed, run } = useDo(load)
  const press = (l: SetupLine): void => {
    const { does, to } = l.button
    if (to === 'devices') void run(addDevice)
    else if (does === 'check') void run(async () => { await ask('models/check', { id: to }); setChecking(l.id); setTimeout(() => setChecking(null), 90_000) })
    else void run(async () => {})
  }
  if (!data) return <Opening error={error} />
  return (
    <>
      <p role="status" className="font-medium">{data.ready ? 'Everything that is needed is ready.' : `${count(data.missing, 'thing is', 'things are')} still missing.`}</p>
      <Quiet>Each line looks for itself. It turns green when the thing is there.</Quiet>
      <Problem words={failed} />
      <ul className="mt-3">
        {data.lines.map((l) => {
          const place = l.button.does === 'open' && l.button.to !== 'devices'
          return (
            <li key={l.id} className={css.line}>
              <span className={css.state} data-state={l.state} role="img" aria-label={SIGN[l.state][1]}>{SIGN[l.state][0]}</span>
              <span className="min-w-[11rem] flex-1"><span className="block font-medium">{l.name}</span><span className="block text-[13px] text-[color:var(--soft)]">{checking === l.id && l.state !== 'ready' ? 'It is being asked a few questions now.' : l.says}</span></span>
              {l.button.does === 'forge' || (place && !onPlace) ? <Link className={css.pill} href={place ? `/dashboard/coworkers?open=${l.button.to}` : l.button.to}>{l.button.words}</Link>
                : place ? <button type="button" className={css.pill} onClick={() => { if (!onPlace!(l.button.to)) window.location.assign(`/dashboard/coworkers?open=${l.button.to}`) }}>{l.button.words}</button>
                  : <button type="button" className={css.pill} disabled={busy || checking === l.id} onClick={() => press(l)}>{l.button.words}</button>}
            </li>
          )
        })}
      </ul>
    </>
  )
}
