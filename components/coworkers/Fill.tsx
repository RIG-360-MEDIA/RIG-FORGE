'use client'

import { useState } from 'react'

import type { FillView } from '@/lib/coworkers/fill-view'

import { api } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'

const NAME: Record<FillView['parts'][number]['part'], [string, string]> = {
  rules: ['Rules', 'how it must work, the same in every job'], tools: ['Tools', 'what it can use and how'], memory: ['What is remembered', 'notes on the person, the company and skills'], talk: ['The talk', 'what the person and the coworker wrote'], results: ['Results', 'pages, files and mails it read'],
}
const n = (x: number): string => x.toLocaleString('en-IN')
const part = (x: number, all: number): number => (all > 0 ? Math.round((x / all) * 100) : 0)

/** For admins: what takes up the room a model has for one job. */
export default function Fill() {
  const [data, setData] = useState<FillView | null>(null)
  const { busy, error, act } = useAct(() => {})
  if (!data) return <><button type="button" className={css.pill} disabled={busy} onClick={() => void act(async () => setData(await api<FillView>('record/fill')))}>What fills the model</button>{error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}</>
  const sum = data.parts.reduce((a, p) => a + p.tokens, 0)
  return (
    <section aria-label="What fills the model" className={`${css.block} ${css.come}`}>
      <h3 className="font-semibold">What fills the model</h3>
      {data.jobs === 0 ? <p className="mt-1 text-sm text-[color:var(--soft)]">No job has run in the last {data.days} days.</p> : (
        <>
          <p className="mt-1 text-sm text-[color:var(--soft)]">A job at its fullest, on average: {n(data.average)} tokens{data.room !== null && <> of the {n(data.room)} the model can read at once</>}. The fullest one had {n(data.most)}. {n(data.jobs)} {data.jobs === 1 ? 'job' : 'jobs'} in the last {data.days} days. A token is a piece of a word; four make about three words.</p>
          <div className={css.bar} aria-hidden="true">{data.parts.filter((p) => p.tokens > 0).map((p) => <span key={p.part} data-part={p.part} style={{ flexGrow: p.tokens }} />)}</div>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {data.parts.map((p) => <li key={p.part} className="flex items-baseline gap-2.5"><span className={css.key} data-part={p.part} aria-hidden="true" /><span className="min-w-0 flex-1">{NAME[p.part][0]}<span className="text-[13px] text-[color:var(--soft)]"> · {NAME[p.part][1]}</span></span><span className="shrink-0 tabular-nums">{n(p.tokens)}<span className="text-[color:var(--soft)]"> · {part(p.tokens, sum)}%</span></span></li>)}
          </ul>
        </>
      )}
    </section>
  )
}
