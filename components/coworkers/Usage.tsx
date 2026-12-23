'use client'

import { useEffect, useState } from 'react'

import type { MarkCount } from '@/lib/coworkers/answer-marks'
import type { Used, UsageView } from '@/lib/coworkers/usage'

import { api, type Sent } from './api'
import css from './coworkers.module.css'

const many = (count: number, what: string): string => `${n(count)} ${what}${count === 1 ? '' : 's'}`
const n = (x: number): string => x.toLocaleString('en-IN')
const rupees = (x: number): string => (x > 0 && x < 1 ? 'less than ₹1' : `₹${n(Math.round(x))}`)
const cost = (u: Used): string => (u.unknown > 0 ? `${rupees(u.cost)} or more` : rupees(u.cost))

/** Thumbs under answers. Those that say nothing about the answer are left out, and that is said. */
const Marks = ({ m }: { m: MarkCount }) => (m.good + m.bad + m.notCounted === 0 ? null : (
  <p className="mt-3 text-sm text-[color:var(--soft)]">{m.good + m.bad > 0 ? `${n(m.good)} of ${n(m.good + m.bad)} marked answers were good.` : 'No mark counts yet.'}{m.notCounted > 0 && ` ${n(m.notCounted)} left out: the answer said something that was not so, or something ran after a no.`}</p>
))

const Row = ({ name, more, end }: { name: string; more: string; end: string }) => (
  <li className="flex items-baseline gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0 flex-1"><span className="block break-words font-medium">{name}</span><span className="text-[13px] text-[color:var(--soft)]">{more}</span></span><span className="shrink-0 tabular-nums">{end}</span></li>
)

/** What was used this month, counted from what really happened. */
export default function Usage() {
  const [data, setData] = useState<Sent<UsageView> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api<Sent<UsageView>>('usage').then(setData, (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }, [])
  if (error) return <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>
  if (!data) return <p role="status" className="text-sm text-[color:var(--soft)]">Adding it up</p>
  const { mine, models, firm } = data
  const month = new Date(data.from).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })
  return (
    <>
      <h3 className="font-semibold">You, in {month}</h3>
      <dl className={css.sums}>
        <div><dt>Jobs</dt><dd>{n(mine.jobs)}</dd></div>
        <div><dt>Words read, about</dt><dd>{n(mine.wordsIn)}</dd></div>
        <div><dt>Words written, about</dt><dd>{n(mine.wordsOut)}</dd></div>
        <div><dt>Cost</dt><dd>{cost(mine)}</dd></div>
      </dl>
      <Marks m={data.marks} />
      {models.length > 0 && <ul className="mt-3">{models.map((m) => <Row key={m.name} name={m.name} more={`${m.inside ? 'Inside RIG' : 'Outside company'} · asked ${many(m.calls, 'time')}`} end={m.cost === null ? 'price not known' : m.inside && m.cost === 0 ? 'no cost' : rupees(m.cost)} />)}</ul>}
      {firm && (
        <>
          <h3 className="mt-8 font-semibold">The whole company</h3>
          <p className="text-sm text-[color:var(--soft)]">{many(firm.all.jobs, 'job')}, {cost(firm.all)}{firm.limit !== null && ` of the ${rupees(firm.limit)} limit for models outside`}.</p>
          <Marks m={firm.marks} />
          <ul className="mt-2">{firm.people.map((p, i) => <Row key={`${p.name}-${i}`} name={p.name} more={many(p.jobs, 'job')} end={cost(p)} />)}</ul>
        </>
      )}
    </>
  )
}
