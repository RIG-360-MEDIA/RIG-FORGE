import { cn } from '@/components/ui/cn'

import { api, removeDevice, type Choices } from './api'
import { Small, Trouble, useAct } from './bits'
import css from './coworkers.module.css'

/** The devices whose fingerprint, face or PIN counts as the person's yes. */
export default function Devices({ devices, onChanged, onAdd }: { devices: Choices['devices']; onChanged: () => void; onAdd: () => void }) {
  const { busy, error, act } = useAct(onChanged)
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">When something is sent, submitted or deleted, one of these asks for your fingerprint, face or PIN.</p>
      <Trouble words={error} />
      <ul className="mt-3">{devices.map((d, i) => <li key={d.id} className="flex items-center gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0 flex-1 break-words font-medium">{d.name}{devices.length > 1 && <span className="font-normal text-[color:var(--soft)]"> · {i + 1}</span>}</span>{devices.length > 1 && <Small off={busy} label={`Take off ${d.name} ${i + 1}`} sure={`Take off "${d.name}"? It can no longer say yes for you.`} onClick={() => void act(() => removeDevice(d.id))}>Take off</Small>}</li>)}</ul>
      {devices.length === 0 && <p className="mt-3 text-[color:var(--soft)]">None yet.</p>}
      <button type="button" className={cn(css.pill, devices.length === 0 && css.solid, 'mt-5')} disabled={busy} onClick={onAdd}>Add this device</button>
      {devices.length === 1 && <p className="mt-3 text-[13px] text-[color:var(--soft)]">Your only device cannot be taken off here. If you lost it, ask an admin.</p>}
    </>
  )
}

/** For an admin: somebody lost their device. */
export function LostDevice({ people }: { people: ReadonlyArray<{ id: string; name: string }> }) {
  const { busy, error, act } = useAct(() => {})
  return (
    <form aria-label="Somebody lost their device" className="mt-10" onSubmit={(e) => {
      e.preventDefault()
      const at = e.currentTarget
      const id = String(new FormData(at).get('person') ?? '')
      const name = people.find((p) => p.id === id)?.name
      if (name && window.confirm(`Take all devices of ${name} off? They add their new one afterwards.`)) void act(() => api('devices/reset', { userId: id })).then((ok) => { if (ok) at.reset() })
    }}>
      <h3 className="font-semibold">Somebody lost their device</h3>
      <p className="text-sm text-[color:var(--soft)]">Then nobody can say yes with it any more.</p>
      <span className="mt-3 flex flex-wrap items-end gap-3"><label className={cn(css.label, 'min-w-48 flex-1')}>Person<select name="person" required className={css.field} defaultValue=""><option value="">Choose</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button type="submit" className={css.pill} disabled={busy}>Take their devices off</button></span>
      <Trouble words={error} />
    </form>
  )
}
