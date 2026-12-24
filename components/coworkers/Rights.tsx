import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { RightAsk, RightsView } from '@/lib/coworkers/rights'

import { api, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'
import { LostDevice } from './Devices'

const KIND: Record<RightsView['things'][number]['kind'], string> = { coworker: 'Coworkers', tools: 'What they can do', added: 'Added tools' }
interface Draft { who: string; what: string; except: string[] }
const EMPTY: Draft = { who: '', what: '', except: [] }

/** What is closed for whom. It only ever takes away. */
export default function Rights() {
  const { data, busy, error, act } = useLoad<Sent<RightsView>>('rights')
  const [d, setD] = useState<Draft>(EMPTY)
  const [tried, setTried] = useState<{ words: string; used: string[] } | null>(null)
  const whom = [...(data?.roles.map((r) => ({ id: JSON.stringify(r.for), name: r.name })) ?? []), ...(data?.people.map((p) => ({ id: JSON.stringify({ kind: 'person', id: p.id }), name: p.name })) ?? [])]
  const one = d.who.includes('"person"')
  const asked = d.who && d.what ? JSON.stringify({ for: JSON.parse(d.who) as RightAsk['for'], what: d.what, except: one ? [] : d.except } satisfies RightAsk) : ''
  useEffect(() => {
    setTried(null)
    if (!asked) return
    let over = false
    api<{ words: string; used: string[] }>('rights', { what: 'try', right: JSON.parse(asked) as RightAsk }).then((r) => { if (!over) setTried(r) }, () => {})
    return () => { over = true }
  }, [asked])
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">Everybody can use everything until you close it here. The head of the company always can.</p>
      <form aria-label="Close something" className={cn(css.card, css.wide, 'mt-4 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); if (tried) void act(() => api('rights', { what: 'close', right: JSON.parse(asked) as RightAsk })).then((ok) => { if (ok) setD(EMPTY) }) }}>
        <label className={css.label}>Close<select className={css.field} value={d.what} onChange={(e) => setD({ ...d, what: e.target.value })}><option value="">Choose</option>{(['coworker', 'tools', 'added'] as const).map((k) => { const of = data.things.filter((t) => t.kind === k); return of.length > 0 && <optgroup key={k} label={KIND[k]}>{of.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup> })}</select></label>
        <label className={css.label}>For<select className={css.field} value={d.who} onChange={(e) => setD({ ...d, who: e.target.value, except: [] })}><option value="">Choose</option>{whom.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        {d.who && !one && <label className={css.label}>But not for<select className={css.field} value="" onChange={(e) => { if (e.target.value) setD({ ...d, except: [...new Set([...d.except, e.target.value])] }) }}><option value="">{d.except.length > 0 ? 'One more person' : 'Nobody left out'}</option>{data.people.filter((p) => !d.except.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {d.except.length > 0 && <span className={css.chips}>{d.except.map((id) => { const name = data.people.find((p) => p.id === id)?.name ?? ''; return <button key={id} type="button" className={css.chip} aria-label={`Do not leave out ${name}`} onClick={() => setD({ ...d, except: d.except.filter((x) => x !== id) })}>{name} ×</button> })}</span>}
        {tried && <div role="status" className="text-sm"><p>{tried.words}</p>{tried.used.length > 0 && <p className={SOFT}>They used it: {tried.used.join(', ')}</p>}</div>}
        <Trouble words={error} />
        <button type="submit" className={cn(css.pill, css.solid, 'self-start')} disabled={busy || !tried}>Close it</button>
      </form>
      <ul className="mt-4">{data.rules.map((r) => <li key={r.id} className="flex items-center gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0 flex-1"><span className="block break-words font-medium"><Plain text={r.what} /></span><span className={SOFT}>Closed for: <Plain text={r.for} />{r.except.length > 0 && <>, but not for <Plain text={r.except.join(', ')} /></>} · by <Plain text={r.by} /></span></span><Small off={busy} label={`Open ${r.what} again`} onClick={() => void act(() => api('rights', { what: 'open', id: r.id }))}>Open again</Small></li>)}</ul>
      <LostDevice people={data.people} />
    </>
  )
}
