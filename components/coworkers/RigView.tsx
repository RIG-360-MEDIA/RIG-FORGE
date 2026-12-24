'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { AlertsView } from '@/lib/coworkers/alerts'
import type { JobReport } from '@/lib/coworkers/job-report'
import type { RigProblem, Sent } from '@/lib/coworkers/problem'
import type { FirmLine, RigViewData } from '@/lib/coworkers/rig-view'

import css from './admin.module.css'
import { ask, count, Fold, Head, Opening, Pick, Problem, Quiet, Row, useDo, useLoad, when, type Text } from './admin-bits'
import { AlertList } from './Alerts'
import { WhatIsSent } from './Problem'

type Data = Text<RigViewData & { reports: RigProblem[]; told: AlertsView }>
const money = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n < 100 ? 2 : 0 })}`
const STATE = { alive: 'works', stopped: 'was stopped', silent: 'gives no sign of life' } as const

function Firm({ f }: { f: Text<FirmLine> }) {
  const sums: Array<[string, string, boolean]> = [
    ['running', String(f.running), false], ['waiting', f.waiting > 0 && f.oldestMinutes !== null ? `${f.waiting} (${f.oldestMinutes} min)` : String(f.waiting), (f.oldestMinutes ?? 0) > 30], ['yes missing', String(f.stuckYes), f.stuckYes > 0],
    ['stuck after yes', String(f.stuckAfterYes), f.stuckAfterYes > 0], ['not sure', String(f.unsure), f.unsure > 0], ['this month', f.percent === null ? money(f.rupees) : `${money(f.rupees)} (${f.percent} %)`, (f.percent ?? 0) >= 80],
  ]
  return (
    <li className="mt-6">
      <p className="flex flex-wrap items-baseline gap-x-3"><span className="font-semibold">{f.name}</span><span className="text-[13px] text-[color:var(--soft)]">{f.off ? 'All stopped. ' : ''}{f.lastWork ? `Last work ${when(f.lastWork)}` : 'No work yet'}</span></p>
      <dl className={css.sums}>{sums.map(([k, v, bad]) => <div key={k} data-bad={bad}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {f.faults.length > 0 && <p className="mt-2 text-[13px] text-[color:var(--soft)]">Faults in a day: {f.faults.slice(0, 6).map((x) => `${x.kind} ${x.n}`).join(', ')}</p>}
    </li>
  )
}

function Report({ r, onDone }: { r: Text<RigProblem>; onDone: () => void }) {
  const { busy, error, run } = useDo(onDone)
  const [reply, setReply] = useState(r.reply ?? '')
  return (
    <li className={css.line}>
      <details className="w-full"><summary className="cursor-pointer"><span className="font-medium">{r.firm}</span> <span className="text-[13px] text-[color:var(--soft)]">{r.status === 'new' ? 'new, ' : r.status === 'closed' ? 'closed, ' : ''}{when(r.at)}</span></summary>
        <div className={cn(css.block, 'mt-3')}><WhatIsSent sent={r.sent as Sent} /></div>
        {r.status === 'closed' ? r.reply && <p className="mt-3 text-sm">Answered: {r.reply}</p> : (
          <div className="mt-3 flex flex-col gap-3">
            <label className={css.label}>Your answer<textarea className={css.field} rows={2} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
            <span className="flex flex-wrap gap-2"><button type="button" className={cn(css.pill, css.solid)} disabled={busy || reply.trim() === ''} onClick={() => void run(() => ask('rig', { what: 'answer', id: r.id, reply, close: true }))}>Answer and close</button><button type="button" className={css.pill} disabled={busy || reply.trim() === ''} onClick={() => void run(() => ask('rig', { what: 'answer', id: r.id, reply, close: false }))}>Answer only</button></span>
          </div>
        )}
        <Problem words={error} />
      </details>
    </li>
  )
}

/** One job, as the firm's admin let RIG see it. */
function Look({ report }: { report: Text<JobReport> }) {
  const lines = [...report.blocked, ...report.unsure, ...report.open, ...report.done]
  return <div className={cn(css.block, 'w-full')}><p className="font-medium">{report.goal ?? 'What was asked stays with the person.'}</p><p className="text-[13px] text-[color:var(--soft)]">{report.coworker}, {when(report.startedAt)}. {report.endedWords} {report.chain.words}</p>
    <ul className="mt-2">{lines.map((l) => <Row key={l.id} name={l.words ?? l.what} says={`${when(l.at)}, ${l.coworker}. ${l.why}`} />)}</ul>{lines.length === 0 && <Quiet>Nothing was done outside the talk.</Quiet>}</div>
}

/** For RIG's own people. Numbers and kinds of faults; a word of a firm only where the firm sent it or let RIG look. */
export default function RigView() {
  const { data, error, load } = useLoad<Data>('rig', 30_000)
  const { busy, error: failed, run } = useDo(load)
  const [look, setLook] = useState<{ id: string; report: Text<JobReport> } | null>(null)
  if (!data) return <Opening error={error} />
  const fresh = data.reports.filter((r) => r.status !== 'closed')
  const closed = data.reports.filter((r) => r.status === 'closed')
  const nameOf = (id: string): string => data.firms.find((f) => f.id === id)?.name ?? id
  return (
    <>
      <Head>Forge itself</Head>
      <AlertList view={data.told} calm="Nothing is wrong." />
      <ul aria-label="Workers" className="mt-2">{data.workers.map((x, i) => <Row key={i} name={`Version ${x.version} ${STATE[x.state]}`} says={`Last sign of life ${when(x.seenAt)}, started ${when(x.startedAt)}`} />)}</ul>
      {data.workers.length === 0 && <Quiet>No worker was ever started.</Quiet>}
      {data.parts.length > 0 && <Quiet>Faults in a day: {data.parts.slice(0, 8).map((p) => `${p.part} (${p.kind}) ${p.n}`).join(', ')}</Quiet>}
      <div className="mt-3 flex"><Pick label="Who at RIG is told" value={data.told.to?.userId ?? ''} first={data.told.to ? null : 'Nobody yet'} from={data.told.people} onPick={(id) => { if (id) void run(() => ask('rig', { what: 'tell', userId: id })) }} /></div>
      <Head>Problems people sent</Head>
      {fresh.length === 0 ? <Quiet>None is open.</Quiet> : <ul aria-label="Problems people sent">{fresh.map((r) => <Report key={r.id} r={r} onDone={load} />)}</ul>}
      {closed.length > 0 && <Fold name={`${closed.length} closed`}><ul>{closed.map((r) => <Report key={r.id} r={r} onDone={load} />)}</ul></Fold>}
      {data.access.length > 0 && (
        <>
          <Head>Jobs you may look at</Head>
          <Quiet>Each look is written in the record of that company.</Quiet>
          <ul aria-label="Jobs you may look at">{data.access.map((a) => <Row key={a.id} name={nameOf(a.orgId)} says={`Until ${when(a.until)}. ${a.looks === 0 ? 'Not looked at yet.' : `Looked at ${count(a.looks, 'time', 'times')}.`}`}>
            <button type="button" className={css.pill} disabled={busy} onClick={() => void run(async () => setLook({ id: a.id, report: await ask<Text<JobReport>>('rig', { what: 'look', id: a.id }) }))}>Look at it</button>{look?.id === a.id && <Look report={look.report} />}
          </Row>)}</ul>
        </>
      )}
      <Problem words={failed} />
      <Head>Every company</Head>
      <ul aria-label="Every company">{data.firms.map((f) => <Firm key={f.id} f={f} />)}</ul>
    </>
  )
}
