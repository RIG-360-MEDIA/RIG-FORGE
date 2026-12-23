'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, confirmed, type Switch } from './api'
import { useAct, when } from './bits'
import css from './coworkers.module.css'

interface Targets { coworkers: Array<{ id: string; name: string }>; tools: Array<{ id: string; name: string }> }
interface StopProps { off: Switch[]; hasDevice: boolean; onChanged: () => void; onAddDevice: () => void }

/** One line for each thing that is stopped. Only an admin of the firm that stopped it can let it work again. */
function Off({ s, admin, hasDevice, busy, onLift, onAddDevice }: { s: Switch; admin: boolean; hasDevice: boolean; busy: boolean; onLift: () => void; onAddDevice: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-[color:var(--line)] py-3">
      <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}</span><span className="text-[13px] text-[color:var(--soft)]">Stopped by {s.by}, {when(s.at)}</span></span>
      {admin && s.ours && (hasDevice ? <button type="button" className={css.pill} disabled={busy} onClick={onLift}>Let them work again</button> : <button type="button" className={css.pill} disabled={busy} onClick={onAddDevice}>Add this device to lift it</button>)}
    </li>
  )
}

export default function StopAll({ off, hasDevice, onChanged, onAddDevice }: StopProps) {
  const { busy, error, act } = useAct(onChanged)
  const [targets, setTargets] = useState<Targets | null>(null)
  const [pick, setPick] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => { api<{ targets: Targets | null }>('switches').then((r) => setTargets(r.targets), () => {}) }, [])
  const jobs = (n: number): string => (n === 0 ? 'No job was running.' : n === 1 ? '1 job was stopped.' : `${n} jobs were stopped.`)
  const stop = (scope: Switch['scope'], target: string) => void act(async () => setSaid(jobs((await api<{ stopped: number }>('switches', { on: false, scope, target })).stopped)))
  const lift = (s: Switch) => void act(async () => { await api('switches', { on: true, scope: s.scope, target: s.target, hash: s.hash, check: await confirmed({ id: `switch:${s.scope}:${s.target}`, hash: s.hash }) }); setSaid('They can work again. Stopped jobs stay stopped.') })
  const allOff = off.some((s) => s.scope === 'all')
  return (
    <>
      <h3 className="font-semibold">Your jobs</h3>
      <p className="mb-3 text-sm text-[color:var(--soft)]">Ends everything you have running now. Repeating jobs start again at their next time.</p>
      <button type="button" className={css.pill} disabled={busy} onClick={() => { if (window.confirm('Stop all your jobs now?')) void act(async () => setSaid(jobs((await api<{ stopped: number }>('stop-all', {})).stopped))) }}>Stop all my jobs</button>
      {targets && (
        <>
          <h3 className="mt-8 font-semibold">The whole company</h3>
          <p className="mb-3 text-sm text-[color:var(--soft)]">Everyone&apos;s jobs end at once and nothing new starts. Only an admin can lift it, with fingerprint, face or PIN.</p>
          <button type="button" className={cn(css.pill, css.danger)} disabled={busy || allOff} onClick={() => { if (window.confirm('Stop all coworkers for everyone in the company?')) stop('all', 'all') }}>Stop all coworkers</button>
          <form className="mt-5 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const [scope, ...id] = pick.split(':'); if (id.length > 0) stop(scope as Switch['scope'], id.join(':')); setPick('') }}>
            <label className={cn(css.label, 'min-w-[14rem] flex-1')}>Or stop only one
              <select className={css.field} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose</option>
                <optgroup label="Coworkers">{targets.coworkers.map((c) => <option key={c.id} value={`coworker:${c.id}`}>{c.name}</option>)}</optgroup>
                <optgroup label="What they can use">{targets.tools.map((t) => <option key={t.id} value={`tool:${t.id}`}>{t.name}</option>)}</optgroup>
              </select>
            </label>
            <button type="submit" className={css.pill} disabled={busy || pick === ''}>Stop it</button>
          </form>
        </>
      )}
      {said && <p role="status" className="mt-4 text-sm">{said}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-[color:var(--bad)]">{error}</p>}
      {off.length > 0 && <><h3 className="mt-8 font-semibold">Stopped now</h3><ul>{off.map((s) => <Off key={`${s.ours}:${s.scope}:${s.target}`} s={s} admin={targets !== null} hasDevice={hasDevice} busy={busy} onLift={() => lift(s)} onAddDevice={onAddDevice} />)}</ul></>}
    </>
  )
}
