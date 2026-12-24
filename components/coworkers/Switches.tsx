'use client'

import { useState } from 'react'

import type { SwitchView, Targets } from '@/lib/coworkers/switches'

import css from './admin.module.css'
import { ask, confirmed, count, Head, Opening, Pick, Problem, Quiet, Row, Sure, useDo, useLoad, when, type Text } from './admin-bits'

type Switch = Text<SwitchView>
const KINDS: ReadonlyArray<{ id: keyof Targets; name: string; scope: SwitchView['scope'] }> = [{ id: 'coworkers', name: 'One coworker', scope: 'coworker' }, { id: 'tools', name: 'One thing they can use', scope: 'tool' }, { id: 'models', name: 'One model', scope: 'tool' }, { id: 'people', name: 'The jobs of one person', scope: 'person' }]

/** All that can be stopped on one page. Stopping is one press and a yes; letting it work again needs the device. */
export default function Switches({ onChanged }: { onChanged?: () => void }) {
  const { data, error, load } = useLoad<{ off: Switch[]; targets: Targets | null }>('switches')
  const { busy, error: failed, run } = useDo(() => { void load(); onChanged?.() })
  const [kind, setKind] = useState<keyof Targets>('coworkers')
  const [target, setTarget] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  const jobs = (n: number): string => (n === 0 ? 'It is stopped. No job was running.' : `It is stopped. ${count(n, 'job was', 'jobs were')} ended.`)
  const stop = (scope: SwitchView['scope'], to: string) => void run(async () => { setSaid(null); setSaid(jobs((await ask<{ stopped: number }>('switches', { on: false, scope, target: to })).stopped)); setTarget('') })
  const lift = (s: Switch) => void run(async () => { setSaid(null); await ask('switches', { on: true, scope: s.scope, target: s.target, hash: s.hash, check: await confirmed({ id: `switch:${s.scope}:${s.target}`, hash: s.hash }) }); setSaid('It works again. Jobs that were ended stay ended.') })
  if (!data) return <Opening error={error} />
  const { off, targets } = data
  const from = targets?.[kind] ?? []
  return (
    <>
      {off.length > 0 && (
        <>
          <Head>Stopped now</Head>
          <ul aria-label="Stopped now">
            {off.map((s) => <Row key={`${s.ours}:${s.scope}:${s.target}`} name={s.scope === 'person' ? `The jobs of ${s.name}` : s.name} says={`Stopped by ${s.by}, ${when(s.at)}`}>{targets && s.ours && <button type="button" className={css.pill} disabled={busy} onClick={() => lift(s)}>Let it work again</button>}</Row>)}
          </ul>
        </>
      )}
      <Head>Your own jobs</Head>
      <Quiet>Ends everything you have running now. Repeating jobs start again at their next time.</Quiet>
      <div className="mt-3"><Sure name="Stop all my jobs" sure="Stop all your jobs now?" yes="Stop them" busy={busy} onYes={() => void run(async () => setSaid(jobs((await ask<{ stopped: number }>('stop-all', {})).stopped)))} /></div>
      {targets && (
        <>
          <Head>The whole company</Head>
          <Quiet>Everyone&apos;s jobs end at once and nothing new starts. Only an admin lifts it, with fingerprint, face or PIN.</Quiet>
          <div className="mt-3"><Sure danger name="Stop all coworkers" sure="Stop every coworker for everyone in the company?" yes="Stop everything" busy={busy} disabled={off.some((s) => s.scope === 'all')} onYes={() => stop('all', 'all')} /></div>
          <Head>Or only one thing</Head>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <Pick label="What" value={kind} first={null} from={KINDS} onPick={(k) => { setKind(k as keyof Targets); setTarget('') }} />
            <Pick label="Which" value={target} first="Choose" from={from} onPick={setTarget} />
          </div>
          <div className="mt-3"><Sure key={`${kind}:${target}`} name="Stop it" sure={`Stop ${kind === 'people' ? 'all jobs of ' : ''}${from.find((x) => x.id === target)?.name ?? ''} now?`} yes="Stop it now" busy={busy} disabled={target === ''} onYes={() => stop(KINDS.find((k) => k.id === kind)!.scope, target)} /></div>
        </>
      )}
      {said && <p role="status" className="mt-4 text-sm">{said}</p>}
      <Problem words={failed} />
    </>
  )
}
