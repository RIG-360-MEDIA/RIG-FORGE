import { useState } from 'react'

import type { FirmCosts, Used } from '@/lib/coworkers/costs'

import type { Sent } from './api'
import { SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'
import { costOf } from './money'

const day = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10)
const many = (n: number, one: string): string => `${n.toLocaleString('en-IN')} ${one}${n === 1 ? '' : 's'}`
const calls = (u: Used): string => `asked ${many(u.calls, 'time')}${u.failed > 0 ? `, ${u.failed} failed` : ''}`
const Row = ({ name, more, end }: { name: string; more: string; end: string }) => <li className="flex items-baseline gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0 flex-1"><span className="block break-words font-medium">{name}</span><span className={SOFT}>{more}</span></span><span className="max-w-[45%] text-right tabular-nums">{end}</span></li>

/** What the models cost the company, for an admin: by model, by person, and the jobs that cost most. */
export default function Costs() {
  const [span, setSpan] = useState(() => ({ from: day(new Date(Date.now() - 29 * 86_400_000)), to: day(new Date()) }))
  const { data, error } = useLoad<Sent<FirmCosts>>(`costs?from=${span.from}&to=${span.to}`)
  const pick = (label: string, key: 'from' | 'to') => <label className={css.label}>{label}<input type="date" className={css.field} required value={span[key]} max={day(new Date())} onChange={(e) => { if (e.target.value) setSpan({ ...span, [key]: e.target.value }) }} /></label>
  return (
    <section aria-label="Costs of the company" className="mt-10">
      <h3 className="font-semibold">What it costs</h3>
      <span className="mt-2 grid gap-3 sm:grid-cols-2">{pick('From', 'from')}{pick('To', 'to')}</span>
      <Trouble words={error} />
      {data && (
        <>
          <p className="mt-4 text-lg font-medium">{costOf(data.all)}</p>
          <p className={SOFT}>Models {calls(data.all)}</p>
          {data.models.length > 0 && <><h4 className="mt-5 text-sm font-medium">By model</h4><ul>{data.models.map((m) => <Row key={m.id} name={m.name} more={`${m.own ? 'On our own machine' : 'Outside company'} · ${calls(m)}`} end={costOf(m)} />)}</ul></>}
          {data.people.length > 0 && <><h4 className="mt-5 text-sm font-medium">By person</h4><ul>{data.people.map((p) => <Row key={p.userId} name={p.name} more={[many(p.jobs, 'job'), ...p.models.slice(0, 3).map((m) => m.name)].join(' · ')} end={costOf(p)} />)}</ul></>}
          {data.jobs.length > 0 && <details className={css.fold}><summary>The jobs that cost most</summary><ul>{data.jobs.map((j) => <Row key={j.id} name={j.name} more={`${when(j.at)} · ${calls(j)}`} end={costOf(j)} />)}</ul></details>}
          {data.cut && <p className={SOFT}>Only the first 500 people are shown.</p>}
        </>
      )}
    </section>
  )
}
