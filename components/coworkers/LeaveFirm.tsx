'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { FirmLeaveView } from '@/lib/coworkers/firm-leaves'

import css from './admin.module.css'
import { ask, confirmed, count, Fold, Opening, Problem, Quiet, Row, Sure, takeFile, useDo, useLoad, when, type Text } from './admin-bits'

const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** Everything as files first. Then a second yes, with the name of the company typed, and all of it is gone for good. */
export default function LeaveFirm() {
  const [every, setEvery] = useState(0)
  const { data, error, load } = useLoad<Text<FirmLeaveView>>('leave-firm', every)
  const { busy, error: failed, run, calm } = useDo(load)
  const [name, setName] = useState('')
  const [without, setWithout] = useState(false)
  const wanted = data && (data.state === 'exporting' || data.state === 'deleting') ? 4000 : 0
  if (wanted !== every) setEvery(wanted)
  if (!data) return error ? <Problem words={error} /> : <Opening error={null} />
  const begin = () => void run(async () => ask('leave-firm', { what: 'begin', check: await confirmed(data.begin) }))
  const end = () => void run(async () => { await ask('leave-firm', { what: 'delete', name, hash: data.delete!.hash, withoutFiles: without, check: await confirmed(data.delete!) }); setName('') })
  const stay = <Sure name="We stay after all" sure="Call it off? The packed files are deleted, everything else stays. Coworkers stay stopped until you let them work again." yes="We stay" busy={busy} onYes={() => void run(() => ask('leave-firm', { what: 'stay' }))} />
  const allTaken = data.parts.every((p) => p.taken)
  const last = data.confirmations[0]
  return (
    <Fold name="The whole company leaves" open={data.state !== 'none'}>
      <section aria-label="The whole company leaves" className="flex flex-col gap-4">
        {data.state === 'none' && (
          <>
            <Quiet>This stops every coworker and packs everything they hold of {data.firm} into files for you. Nothing is deleted by it. Deleting is a second step, and until then you can call it off.</Quiet>
            {data.mayDelete ? <div><Sure name="Stop everything and pack it" sure="Every coworker stops for everyone in the company. Begin?" yes="Begin" busy={busy} onYes={begin} /></div> : <Quiet>Only the head of your company can begin this.</Quiet>}
          </>
        )}
        {data.state === 'exporting' && <><p role="status">Everything is being packed. {count(data.parts.length, 'file is', 'files are')} ready so far. You can leave this page.</p><div>{stay}</div></>}
        {data.state === 'ready' && (
          <>
            <div><p className="font-medium">1. Take the files</p><ul aria-label="Files to take">{data.parts.map((p) => <Row key={p.no} name={p.what} says={`${size(p.size)}${p.taken ? ', taken' : ''}`}><button type="button" className={css.pill} disabled={busy} onClick={() => void run(() => takeFile('leave-firm/file', { what: 'part', no: p.no }))}>{p.taken ? 'Take it again' : 'Take it'}</button></Row>)}</ul></div>
            {data.mayDelete ? (
              <form className={cn(css.block, 'flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); end() }}>
                <p className="font-medium">2. Delete everything for good</p>
                <p className="text-sm">All talks, files, notes, rules and the record of {data.firm} in coworkers. Nobody can bring it back, not even RIG.</p>
                {data.holds > 0 && <p className={cn(css.warn, 'text-sm')}>{count(data.holds, 'thing is', 'things are')} kept on purpose. Let that go first, under Keep.</p>}
                {!allTaken && <label className={css.tick}><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} />I do not want the files that are not taken yet</label>}
                <label className={css.label}>Write the name of your company: {data.firm}<input className={css.field} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); calm() }} /></label>
                <span><button type="submit" className={cn(css.pill, css.danger)} disabled={busy || name.trim() === '' || data.holds > 0 || (!allTaken && !without)}>Delete everything for good</button></span>
              </form>
            ) : <Quiet>Only the head of your company can delete it.</Quiet>}
            <div>{stay}</div>
          </>
        )}
        {data.state === 'deleting' && <p role="status">Everything is being deleted. {count(data.gone, 'entry is', 'entries are')} gone so far.{data.stuck ? ' Something waits, so RIG was told.' : ''}</p>}
        {data.state === 'gone' && last && (
          <div className={css.block}>
            <p role="status" className="font-medium">Everything of {last.firm} is deleted.</p>
            <p className="mt-1 text-sm text-[color:var(--soft)]">{count(last.rows, 'entry', 'entries')}, done {when(last.doneAt)}. Confirmed by {last.by}.</p>
            <button type="button" className={cn(css.pill, 'mt-3')} disabled={busy} onClick={() => void run(() => takeFile('leave-firm/file', { what: 'confirmation' }))}>Take the confirmation</button>
          </div>
        )}
        <Problem words={failed} />
      </section>
    </Fold>
  )
}
