'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Along, ProblemView, Sent } from '@/lib/coworkers/problem'

import css from './admin.module.css'
import { ask, Head, Opening, Pick, Problem as Trouble, Quiet, useDo, useLoad, when, type Text } from './admin-bits'

interface Data { choices: Array<{ id: Along; name: string }>; mine: Array<Text<ProblemView>> }
const NAMES: Record<keyof Sent, string> = { job: 'Number of the job', status: 'How it stands', asked: 'Asked for', changed: 'Last changed', coworkers: 'Coworkers in it', steps: 'Steps', faults: 'What went wrong', words: 'What you write to RIG', question: 'What you asked', answer: 'The answer', done: 'What was done', files: 'Names of files', talk: 'What was written' }
const STATUS: Record<string, string> = { queued: 'Waits for its turn', working: 'Working', waiting: 'Waits for someone', paused: 'Stands still', done: 'Finished', failed: 'Did not work', stopped: 'Stopped', unsure: 'Not sure' }

const LONG = 1200
/** Every part of what is sent, also one this screen has no name for. Nothing goes that does not stand here. */
export function WhatIsSent({ sent }: { sent: Sent }) {
  const say = (k: string, v: unknown): string => {
    if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) return 'Nothing'
    if (k === 'asked' || k === 'changed') return when(v as string)
    if (k === 'status') return STATUS[v as string] ?? String(v)
    if (k === 'faults') return (v as Sent['faults']).map((f) => `${f.what}: ${f.how}${f.n > 1 ? ` (${f.n} times)` : ''}`).join('\n')
    if (k === 'talk') return (v as NonNullable<Sent['talk']>).map((m) => `${m.from === 'you' ? 'You' : 'Coworker'}: ${m.text}`).join('\n\n')
    return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') : typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
  // Every part is seen without scrolling, so nobody sends what they did not notice. Only a long text scrolls, in its own place.
  return (
    <dl className={css.sent} aria-label="What is sent">
      {Object.entries(sent).map(([k, v]) => { const text = say(k, v); const long = text.length > LONG; return <div key={k}><dt>{NAMES[k as keyof Sent] ?? k}</dt><dd className={long ? css.scroll : undefined} tabIndex={long ? 0 : undefined}>{text}</dd></div> })}
    </dl>
  )
}

/** Tells RIG about a problem in one job. `jobId`: opened from that job. */
export default function Problem({ jobId = '' }: { jobId?: string }) {
  const { data, error, load } = useLoad<Data>('problem')
  const { data: jobs } = useLoad<{ jobs: Array<{ id: string; title: string }> }>('jobs')
  const { busy, error: failed, run } = useDo(load)
  const [job, setJob] = useState(jobId)
  const [along, setAlong] = useState<Along[]>([])
  const [words, setWords] = useState('')
  const [seen, setSeen] = useState<{ sent: Sent; hash: string } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [again, setAgain] = useState(0)
  // Shown anew after each change, a moment after the last key. Until then there is nothing to send.
  useEffect(() => {
    setSeen(null)
    if (!job) return
    let over = false
    const t = setTimeout(() => ask<{ sent: Sent; hash: string }>('problem', { what: 'look', jobId: job, along, words }).then((r) => { if (!over) setSeen(r) }, () => { if (!over) setJob('') }), 350)
    return () => { over = true; clearTimeout(t) }
  }, [job, along, words, again])
  if (!data) return <Opening error={error} />
  const list = jobs?.jobs.map((j) => ({ id: j.id, name: j.title })) ?? []
  const from = job && !list.some((j) => j.id === job) ? [{ id: job, name: `Job ${job.slice(0, 8)}` }, ...list] : list
  const send = () => void run(async () => {
    try { await ask('problem', { what: 'send', jobId: job, along, words, hash: seen!.hash }) } catch (e) { setAgain((n) => n + 1); throw e }
    setSaid('Sent. RIG answers here, and the bell tells you.'); setJob(''); setAlong([]); setWords('')
  })
  return (
    <>
      <Head>Tell RIG about a problem</Head>
      <Quiet>RIG gets the number of the job, its times and what kind of thing went wrong. Your words go only if you tick them.</Quiet>
      <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (seen) send() }}>
        <div className="flex"><Pick label="Which job" value={job} first="Choose" from={from} onPick={(id) => { setSaid(null); setJob(id) }} /></div>
        {job && (
          <>
            <label className={css.label}>What went wrong, in your words<textarea className={css.field} rows={3} maxLength={2000} value={words} onChange={(e) => setWords(e.target.value)} /></label>
            <fieldset><legend className="text-[13px] text-[color:var(--soft)]">Send along</legend>{data.choices.map((c) => <label key={c.id} className={css.tick}><input type="checkbox" checked={along.includes(c.id)} onChange={(e) => setAlong(e.target.checked ? [...along, c.id] : along.filter((x) => x !== c.id))} />{c.name}</label>)}</fieldset>
            <section aria-label="Exactly this is sent" className={css.block} aria-busy={!seen}><p className="mb-3 font-medium">Exactly this is sent</p>{seen ? <WhatIsSent sent={seen.sent} /> : <p role="status" className="text-sm">One moment</p>}</section>
            <span><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || !seen}>Send it to RIG</button></span>
          </>
        )}
      </form>
      {said && <p role="status" className="mt-4 text-sm">{said}</p>}
      <Trouble words={failed} />
      {data.mine.length > 0 && <><Head>What you told RIG</Head><ul aria-label="What you told RIG">{data.mine.map((m) => <li key={m.id} className={css.line}><details className="w-full"><summary className="cursor-pointer"><span className="font-medium">{m.reply ?? (m.status === 'new' ? 'RIG has not read it yet.' : m.status === 'closed' ? 'RIG closed it.' : 'RIG has read it.')}</span><span className="block text-[13px] text-[color:var(--soft)]">Sent {when(m.at)}</span></summary><div className={cn(css.block, 'mt-3')}><WhatIsSent sent={m.sent as Sent} /></div></details></li>)}</ul></>}
    </>
  )
}
