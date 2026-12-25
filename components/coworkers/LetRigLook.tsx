'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { AccessView } from '@/lib/coworkers/rig-access'

import css from './admin.module.css'
import { ask, count, Head, Opening, Pick, Problem, Quiet, Row, useDo, useLoad, when, type Text } from './admin-bits'

const HOURS = [1, 4, 24, 72].map((h) => ({ id: String(h), name: count(h, 'hour', 'hours') }))

/** An admin lets RIG look at one job for some hours. It ends alone, and every look is written down here. */
export default function LetRigLook({ jobId = '' }: { jobId?: string }) {
  const { data, error, load } = useLoad<{ list: Array<Text<AccessView>> }>('rig-access')
  const { busy, error: failed, run } = useDo(load)
  const [job, setJob] = useState(jobId)
  const [hours, setHours] = useState('4')
  const [why, setWhy] = useState('')
  if (!data) return <Opening error={error} />
  return (
    <>
      <Head>Let RIG look at a job</Head>
      <Quiet>RIG sees what was done and when, not what the person wrote. In a job of your own RIG reads all of it. The person whose job it is hears about it.</Quiet>
      <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await ask('rig-access', { what: 'give', jobId: job.trim(), hours: Number(hours), why }); setJob(''); setWhy('') }) }}>
        <div className="flex flex-wrap gap-3"><label className={cn(css.label, 'min-w-[12rem] flex-[2]')}>Number of the job<input className={css.field} value={job} maxLength={100} onChange={(e) => setJob(e.target.value)} /></label><Pick label="For" value={hours} first={null} from={HOURS} onPick={setHours} /></div>
        <label className={css.label}>Why<input className={css.field} value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></label>
        <span><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || job.trim() === '' || why.trim() === ''}>Let RIG look</button></span>
      </form>
      <Problem words={failed} />
      <ul aria-label="What RIG may look at" className="mt-2">{data.list.map((a) => <Row key={a.id} name={a.why} says={`Job ${a.jobId.slice(0, 8)}, by ${a.by}. ${a.open ? 'Until' : 'Over since'} ${when(a.until)}. ${a.looks === 0 ? 'RIG has not looked.' : `RIG looked ${count(a.looks, 'time', 'times')}, last ${when(a.lastLook!)}.`}`}>{a.open && <button type="button" className={css.pill} disabled={busy} onClick={() => void run(() => ask('rig-access', { what: 'end', id: a.id }))}>End it now</button>}</Row>)}</ul>
    </>
  )
}
