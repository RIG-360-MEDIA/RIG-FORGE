'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { OfferSent } from '@/lib/coworkers/hand-over'
import type { LeavePlan, LeaveView } from '@/lib/coworkers/person-leaves'

import css from './admin.module.css'
import { ask, count, Fold, Head, Opening, Pick, Problem, Quiet, Row, Sure, useDo, useLoad, when, type Text } from './admin-bits'
import LeaveFirm from './LeaveFirm'

interface People { people: Array<{ id: string; name: string; active: boolean }>; left: Array<Text<LeaveView>>; offers: Array<Text<OfferSent>> }
interface Looked { plan: LeavePlan; seen: string }
const OFFER: Record<OfferSent['status'], string> = { offered: 'not answered yet', accepted: 'took it', refused: 'said no', over: 'did not answer in time' }

/** One line for each thing that is really there. What is not there is not said. */
function Plan({ plan }: { plan: LeavePlan }) {
  const stops = [
    plan.jobs > 0 && `${count(plan.jobs, 'running job ends', 'running jobs end')}`, plan.cards > 0 && `${count(plan.cards, 'request that waits for their yes is', 'requests that wait for their yes are')} dropped`,
    plan.computers.length > 0 && `Unlinked: ${plan.computers.join(', ')}`, plan.devices > 0 && `${count(plan.devices, 'device', 'devices')} for the check no longer counts`,
    plan.ends > 0 && `${count(plan.ends, 'watch of their own folders or emails ends', 'watches of their own folders or emails end')}`, plan.mailStarts > 0 && `Emails no longer start a job for them (${count(plan.mailStarts, 'sender', 'senders')})`,
    plan.reminders > 0 && `${count(plan.reminders, 'reminder is', 'reminders are')} dropped`, plan.boards > 0 && `${count(plan.boards, 'board of work stops', 'boards of work stop')}`,
    plan.callers.length > 0 && `Closed for other programs: ${plan.callers.join(', ')}`, plan.signedIn.length > 0 && `Signed out: ${plan.signedIn.join(', ')}. Someone else has to sign in there again`, plan.microsoft && 'Signed out of Microsoft 365',
  ].filter((x): x is string => Boolean(x))
  const goes = [plan.privateNotes > 0 && count(plan.privateNotes, 'private note', 'private notes'), plan.ownCoworkers > 0 && count(plan.ownCoworkers, 'coworker they made for themselves', 'coworkers they made for themselves')].filter((x): x is string => Boolean(x))
  const stays = [plan.stays.jobs > 0 && count(plan.stays.jobs, 'job with its answer', 'jobs with their answers'), plan.stays.files > 0 && count(plan.stays.files, 'file', 'files'), plan.stays.sharedNotes > 0 && count(plan.stays.sharedNotes, 'shared note', 'shared notes')].filter((x): x is string => Boolean(x))
  const you = [
    plan.stillSignsIn && 'They can still sign in to Forge. End that on the People page.', plan.knowsKey.length > 0 && `They typed the key of: ${plan.knowsKey.join(', ')}. It still works, so change it at that service.`, plan.google && 'Their Google account is still connected in Forge.',
    plan.held && 'Something of theirs is kept on purpose. Their private things are deleted when that ends.',
  ].filter((x): x is string => Boolean(x))
  const part = (name: string, all: string[]) => all.length > 0 && <div><dt>{name}</dt><dd><ul className="list-disc pl-5">{all.map((x) => <li key={x}>{x}</li>)}</ul></dd></div>
  return <dl className={css.sent}>{part('Stops at once', stops)}{part('Is deleted', goes)}{part('Stays, because it is work of the company', stays)}{part('You still have to do', you)}{stops.length + goes.length === 0 && <p>They have nothing running and nothing private here.</p>}</dl>
}

/** A person leaves, or the whole company does. Both say first what will happen. */
export default function Leave() {
  const { data, error, load } = useLoad<People>('leave-person')
  const { busy, error: failed, run } = useDo(load)
  const [who, setWho] = useState('')
  const [looked, setLooked] = useState<Looked | null>(null)
  const [handTo, setHandTo] = useState<Record<string, string>>({})
  const [senior, setSenior] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  const look = (id: string) => ask<Looked>('leave-person', { what: 'look', userId: id }).then(setLooked)
  useEffect(() => { setLooked(null); setHandTo({}); setSenior(''); if (who) void run(() => look(who)) }, [who]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Opening error={error} />
  const others = data.people.filter((p) => p.active && p.id !== who)
  const go = (name: string) => void run(async () => {
    try {
      await ask('leave-person', { what: 'leave', userId: who, seen: looked!.seen, handTo: Object.fromEntries(Object.entries(handTo).filter(([, to]) => to)), senior: senior || null })
      setWho(''); setSaid(`${name} has no coworkers any more. Their private things are being deleted now.`)
    } catch (e) { await look(who); throw e }
  })
  return (
    <>
      <Head>A person leaves</Head>
      <Quiet>Ends what coworkers do for them, and deletes what is private. The work of the company stays.</Quiet>
      <div className="mt-3 flex"><Pick label="Who" value={who} first="Choose" from={data.people.map((p) => ({ id: p.id, name: p.active ? p.name : `${p.name} (cannot sign in any more)` }))} onPick={(id) => { setSaid(null); setWho(id) }} /></div>
      {looked && (
        <section aria-label={`What happens when ${looked.plan.name} leaves`} className={cn(css.block, 'mt-4')}>
          <Plan plan={looked.plan} />
          {looked.plan.repeats.length > 0 && <div className="mt-4 flex flex-col gap-3">{looked.plan.repeats.map((r) => <Pick key={r.id} label={r.page ? `Looks at a web page: ${r.when}` : `Repeating job with ${r.coworker}: ${r.when}`} value={handTo[r.id] ?? ''} first="It ends" from={others.map((p) => ({ id: p.id, name: `Ask ${p.name} to go on with it` }))} onPick={(to) => setHandTo({ ...handTo, [r.id]: to })} />)}</div>}
          {looked.plan.seniorFor + looked.plan.cardsOfOthers > 0 && <div className="mt-4 flex"><Pick label="Colleagues need their yes for some things. Who says yes from now on?" value={senior} first="I do" from={others} onPick={setSenior} /></div>}
          <div className="mt-5"><Sure danger name={`Take ${looked.plan.name} out`} sure={`This cannot be taken back. Take ${looked.plan.name} out now?`} yes="Yes, now" busy={busy} onYes={() => go(looked.plan.name)} /></div>
        </section>
      )}
      {said && <p role="status" className="mt-4 text-sm">{said}</p>}
      <Problem words={failed} />
      {data.left.length > 0 && <Fold name={count(data.left.length, 'person has left', 'people have left')}><ul>{data.left.map((l) => <Row key={`${l.userId}${l.at}`} name={l.name} says={`${when(l.at)}, by ${l.by}. ${l.waitsForHold ? 'Private things wait, because something is kept on purpose.' : l.status === 'done' ? 'Everything private is deleted.' : 'Private things are being deleted.'}`} />)}</ul>
        {data.offers.length > 0 && <ul aria-label="Repeating jobs that were offered">{data.offers.map((o) => <Row key={o.id} name={`A repeating job of ${o.from}`} says={`${o.to} ${OFFER[o.status]}`} />)}</ul>}</Fold>}
      <LeaveFirm />
    </>
  )
}
