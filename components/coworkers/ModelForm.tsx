'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { AdminModel, AdminPage, ModelDetails } from '@/lib/coworkers/model-admin'

import type { Sent } from './api'
import css from './coworkers.module.css'
import { num } from './modelBits'
import own from './models.module.css'

export type Page = Sent<AdminPage>
export type Known = Sent<AdminModel>
/** What is typed, before it is a number. */
export interface Typed { name: string; reads: string; writes: string; rupeesIn: string; rupeesOut: string; free: boolean; work: boolean; paid: boolean; roles: string[]; people: string[]; spareId: string }
export const EMPTY: Typed = { name: '', reads: '', writes: '', rupeesIn: '', rupeesOut: '', free: false, work: false, paid: false, roles: [], people: [], spareId: '' }
export const typedOf = (m: Known): Typed => ({ name: m.name, reads: String(m.reads), writes: String(m.writes), rupeesIn: String(m.rupeesIn), rupeesOut: String(m.rupeesOut), free: m.rupeesIn === 0 && m.rupeesOut === 0, work: m.work, paid: m.paid, roles: m.roles, people: m.people, spareId: m.spareId ?? '' })
/** What is not a number becomes -1, which the server refuses with words. */
const real = (text: string): number => { const n = num(text); return Number.isFinite(n) ? n : -1 }
export const detailsOf = (t: Typed): ModelDetails => ({ name: t.name, reads: real(t.reads), writes: real(t.writes), rupeesIn: t.free ? 0 : real(t.rupeesIn), rupeesOut: t.free ? 0 : real(t.rupeesOut), free: t.free, work: t.work, paid: t.paid, roles: t.roles, people: t.people, spareId: t.spareId || null })

const role = (r: string): string => { const w = r.toLowerCase().replace(/_/g, ' '); return w[0]!.toUpperCase() + w.slice(1) }
const without = (all: string[], x: string): string[] => (all.includes(x) ? all.filter((y) => y !== x) : [...all, x])

/** Price, size, what for and for whom. The same for a new model and for one that is there. */
export default function ModelForm({ value: t, page, about, own: ours, not, onChange }: { value: Typed; page: Page; /** One line of the service, before work content is allowed. */ about: string | null; /** A model of RIG: only what for and for whom. */ own?: boolean; /** Itself: no spare for itself. */ not?: string; onChange: (t: Typed) => void }) {
  const [some, setSome] = useState(t.roles.length + t.people.length > 0)
  const set = (part: Partial<Typed>) => onChange({ ...t, ...part })
  const field = (label: string, key: 'name' | 'reads' | 'writes' | 'rupeesIn' | 'rupeesOut', off = false) => (
    <label className={css.label}>{label}<input className={css.field} inputMode={key === 'name' ? 'text' : 'decimal'} disabled={off} value={off ? '' : t[key]} onChange={(e) => set({ [key]: e.target.value })} /></label>
  )
  const tick = (label: string, on: boolean, change: (on: boolean) => void) => <label className={own.tickBox}><input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} /><span>{label}</span></label>
  return (
    <>
      {!ours && (
        <>
          {field('Name people see', 'name')}
          <div className="grid grid-cols-2 gap-3">{field('₹ for a million words read', 'rupeesIn', t.free)}{field('₹ for a million words written', 'rupeesOut', t.free)}</div>
          {tick('It costs nothing', t.free, (free) => set({ free }))}
          <div className="grid grid-cols-2 gap-3">{field('Words it reads at once', 'reads')}{field('Words it writes at most', 'writes')}</div>
          <p className={own.fine}>“Words” are counted the way the service counts them (tokens). The limits for money use these prices, so copy them from its price page.</p>
        </>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-medium">What may it read?</legend>
        {ours && <p className={own.fine}>It stands in our own office, so it may read everything a job holds.</p>}
        {!ours && tick('Work content, like tasks, letters and drawings of a project', t.work, (work) => set({ work }))}
        {!ours && t.work && tick('We pay for this account, and it does not train on what we send', t.paid, (paid) => set({ paid }))}
        {!ours && about && <p className={own.fine}>{about}</p>}
        {!ours && <p className={own.fine}>Private content, like mail, money and people’s details, never goes to a model outside.</p>}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-medium">Who may use it?</legend>
        <span className={own.pick}>
          <button type="button" className={css.pill} aria-pressed={!some} onClick={() => { setSome(false); set({ roles: [], people: [] }) }}>Everybody</button>
          <button type="button" className={css.pill} aria-pressed={some} onClick={() => setSome(true)}>Only some</button>
        </span>
        {some && <span className={own.pick} role="group" aria-label="Roles">{page.roles.map((r) => <button key={r} type="button" className={css.pill} aria-pressed={t.roles.includes(r)} onClick={() => set({ roles: without(t.roles, r) })}>{role(r)}</button>)}</span>}
        {some && (
          <>
            <label className={css.label}>Add a person<select className={css.field} value="" onChange={(e) => { if (e.target.value) set({ people: without(t.people, e.target.value) }) }}><option value="">Choose</option>{page.people.filter((p) => !t.people.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {t.people.length > 0 && <span className={own.pick}>{t.people.map((id) => { const name = page.people.find((p) => p.id === id)?.name ?? 'Someone who left'; return <button key={id} type="button" className={cn(css.pill)} aria-label={`Take ${name} off`} onClick={() => set({ people: without(t.people, id) })}>{name} ×</button> })}</span>}
          </>
        )}
      </fieldset>
      {!ours && (
        <label className={css.label}>If it does not answer
          <select className={css.field} value={t.spareId} onChange={(e) => set({ spareId: e.target.value })}>
            <option value="">Wait for it. Ask no other model</option>
            {page.models.filter((m) => m.id !== not && m.state === 'on').map((m) => <option key={m.id} value={m.id}>Ask {m.name} ({m.inside ? 'in our office' : 'outside company'})</option>)}
          </select>
        </label>
      )}
    </>
  )
}
