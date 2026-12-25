'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Mate, type Mates } from './api'
import css from './coworkers.module.css'
import Face from './Face'
import MateVersions from './MateVersions'

const EMPTY: Omit<Mate, 'id'> & { id: string | null } = { id: null, name: '', does: '', instructions: '', tools: ['web', 'files'], version: 0 }

/** Make a coworker of your own, or change one. It works as you, so it can never do more than you can. */
export default function MateForm({ id, onDone }: { id: string | null; onDone: (id: string | null) => void }) {
  const [data, setData] = useState<Mates | null>(null)
  const [m, setM] = useState(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    api<Mates>('mates').then((d) => { setData(d); const had = d.mine.find((x) => x.id === id); if (had) setM(had) /* a new one keeps what was typed while this loaded */; else if (id !== null) setError('This is no longer here.') }, (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.'))
  }, [id, round])
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true)
    setError(null)
    await fn().then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.'))
    setBusy(false)
  }
  // Nobody types into a form that is about to be filled: the words would be gone a moment later.
  if (id !== null && m.id === null) return <p role={error ? 'alert' : 'status'} className={cn('mx-auto w-full max-w-2xl px-4 text-sm md:px-6', error ? 'text-[color:var(--bad)]' : 'text-[color:var(--soft)]')}>{error ?? 'Opening it'}</p>
  return (
    <form className={cn('mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pb-10 md:px-6', css.come)} onSubmit={(e) => { e.preventDefault(); void act(async () => (await api<{ id: string }>('mates', { id: m.id, name: m.name, does: m.does, instructions: m.instructions, tools: m.tools, ...(m.id ? { seen: m.version } : {}) })).id) }}>
      <span className="flex items-center gap-4">
        <Face id={m.id ?? 'new'} size={64} />
        <span><h2 className="text-[1.6rem] font-medium tracking-tight">{m.id ? m.name : 'New coworker'}</h2><p className="text-sm text-[color:var(--soft)]">It works as you, so it can never do more than you can. Only you see it.</p></span>
      </span>
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}
      <label className={css.label}>Name<input required maxLength={40} className={css.field} value={m.name} placeholder="Notice watcher" onChange={(e) => setM({ ...m, name: e.target.value })} /></label>
      <label className={css.label}>What it does<input required maxLength={160} className={css.field} value={m.does} placeholder="Reads city notices and tells me what affects us" onChange={(e) => setM({ ...m, does: e.target.value })} /></label>
      <label className={css.label}>How it should work<textarea required maxLength={6000} rows={7} className={css.field} value={m.instructions} placeholder={'Look at the city’s notice page.\nTell me only about building rules and fees.\nAlways give the link.'} onChange={(e) => setM({ ...m, instructions: e.target.value })} /></label>
      <fieldset className="flex flex-col gap-1">
        <legend className="pb-2 text-[13px] text-[color:var(--soft)]">What it may use</legend>
        {data?.groups.map((g) => (
          <label key={g.id} className="flex min-h-10 items-center gap-3 text-sm">
            <input type="checkbox" role="switch" className={css.switch} checked={m.tools.includes(g.id)} onChange={(e) => setM({ ...m, tools: e.target.checked ? [...m.tools, g.id] : m.tools.filter((x) => x !== g.id) })} />{g.name}
          </label>
        ))}
      </fieldset>
      <p className="text-[13px] text-[color:var(--soft)]">It still asks you before it sends, submits, publishes or deletes anything.</p>
      <span className="flex flex-wrap gap-2">
        <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || !data}>{m.id ? 'Save' : 'Make it'}</button>
        <button type="button" className={css.pill} onClick={() => onDone(m.id)}>Cancel</button>
        {m.id && <button type="button" className={cn(css.text, 'ml-auto text-sm')} disabled={busy} onClick={() => { if (window.confirm(`Remove ${m.name}? Its repeating jobs stop. Finished jobs stay.`)) void act(async () => { await api('mates/remove', { id: m.id }); return null }) }}>Remove</button>}
      </span>
      {m.id && <MateVersions key={round} id={m.id} groupName={(g) => data?.groups.find((x) => x.id === g)?.name ?? g} onBack={() => setRound(round + 1)} />}
    </form>
  )
}
