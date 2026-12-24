'use client'

import type { AlertsView } from '@/lib/coworkers/alerts'

import css from './admin.module.css'
import { ask, count, Fold, Head, Opening, Pick, Problem, Quiet, Row, useDo, useLoad, when, type Text } from './admin-bits'

type View = Text<AlertsView>

/** What is wrong now. Also used in RIG's view, for Forge itself. */
export function AlertList({ view, calm }: { view: View; calm: string }) {
  return (
    <>
      {view.open.length === 0 ? <p role="status" className="mt-2">{calm}</p> : <ul aria-label="Wrong now" className="mt-1">{view.open.map((a) => <li key={`${a.kind}${a.since}`} className={`${css.warn} mt-2`}><span className="block font-medium">{a.words}</span><span className="block text-[13px] text-[color:var(--soft)]">Since {when(a.since)}. {a.told ? `${a.told} was told.` : 'Nobody was told yet.'}</span></li>)}</ul>}
      {view.before.length > 0 && <Fold name={`${count(view.before.length, 'time', 'times')} something was wrong before`}><ul>{view.before.map((a) => <Row key={`${a.kind}${a.since}`} name={a.words} says={`${when(a.since)} until ${a.over ? when(a.over) : 'now'}`} />)}</ul></Fold>}
    </>
  )
}

export default function Alerts() {
  const { data, error, load } = useLoad<View>('alerts', 30_000)
  const { busy, error: failed, run } = useDo(load)
  if (!data) return <Opening error={error} />
  return (
    <>
      <Head>Wrong now</Head>
      <AlertList view={data} calm="Nothing is wrong." />
      <Head>Who is told</Head>
      <Quiet>One person hears it by the bell in Forge: once when something is wrong, and once when it is over.</Quiet>
      <div className="mt-3 flex" aria-busy={busy}><Pick label="Person" value={data.to?.userId ?? ''} first={data.to ? null : 'Nobody chosen, so one admin is told'} from={data.people} onPick={(id) => { if (id) void run(() => ask('alerts', { userId: id })) }} /></div>
      <Problem words={failed} />
    </>
  )
}
