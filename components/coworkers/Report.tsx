import { Download, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { cn } from '@/components/ui/cn'
import type { JobReport, ReportLine } from '@/lib/coworkers/job-report'

import { api, takeReport, type Sent } from './api'
import { Plain, Trouble, useAct, useLoad, when } from './bits'
import css from './coworkers.module.css'
import { costOf } from './money'

type Lines = Sent<ReportLine>[]
const PARTS = [['unsure', 'Not sure it happened'], ['open', 'Still waiting'], ['agreed', 'With a yes'], ['sent', 'Sent'], ['done', 'Done'], ['blocked', 'Did not happen'], ['read', 'Only looked up']] as const
const AGAIN_MS = 1500
const TRIES = 60

function Part({ name, lines, folded }: { name: string; lines: Lines; folded: boolean }) {
  if (lines.length === 0) return null
  return (
    <details open={!folded} className="border-b border-[color:var(--line)] py-3">
      <summary className={css.blockTop}><span className="font-semibold">{name}</span><span className="text-[13px] text-[color:var(--soft)]">{lines.length}</span></summary>
      <ul aria-label={name} className="flex flex-col gap-2.5 pt-2.5 text-sm">
        {lines.map((l) => (
          <li key={l.id} className="break-words">
            <Plain text={l.words ?? l.what} />
            {!l.trusted && <span className="block font-medium text-[color:var(--bad)]">This line does not fit the record. It may have been changed afterwards.</span>}
            <span className="block text-[13px] text-[color:var(--soft)]">{[when(l.at), l.coworker, l.yes && `yes by ${l.yes.by}`, l.no && `no by ${l.no.by}`, l.takenBack && 'taken back afterwards'].filter(Boolean).join(' · ')}. {l.why}</span>
            {l.proof && <span className="block break-all text-[13px] text-[color:var(--faint)]"><Plain text={l.proof} /></span>}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** What one job really did, from the record that cannot be changed quietly. */
export default function Report({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const { data: r, error } = useLoad<Sent<JobReport>>(`jobs/${encodeURIComponent(jobId)}/report`)
  const { busy, error: notMade, act } = useAct(() => {})
  useEffect(() => { box.current?.showModal() }, [])
  const word = () => void act(async () => {
    await api(`jobs/${encodeURIComponent(jobId)}/report`, { what: 'ask' })
    for (let i = 0; i < TRIES; i++) { if (await takeReport(jobId)) return; await new Promise((ok) => setTimeout(ok, AGAIN_MS)) }
    throw new Error('This takes longer than usual. Try again later.')
  })
  return (
    <dialog ref={box} aria-label="Report of this job" className={css.look} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current?.close() }}>
      <div className={css.lookIn}>
        <header className="flex items-center gap-3 border-b border-[color:var(--line)] px-5 py-3.5">
          <h2 className="min-w-0 flex-1 truncate font-semibold">Report</h2>
          {r && <button type="button" className={css.pill} disabled={busy} onClick={word}><Download size={15} aria-hidden="true" />{busy ? 'Making it' : 'As a Word file'}</button>}
          <button type="button" className={css.round} aria-label="Close" onClick={() => box.current?.close()}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <Trouble words={error ?? notMade} />
          {!r && !error && <p role="status" className="text-[color:var(--soft)]">Opening</p>}
          {r && (
            <>
              {r.goal && <p className="whitespace-pre-wrap break-words text-lg font-medium"><Plain text={r.goal} /></p>}
              <p className="pt-1 text-sm text-[color:var(--soft)]">{[r.person, r.coworker, r.project, when(r.startedAt)].filter(Boolean).join(' · ')}</p>
              <p className="text-sm text-[color:var(--soft)]">{r.startedWords} {r.endedWords}</p>
              <p className={cn('mt-3 text-sm', r.chain.ok ? 'text-[color:var(--soft)]' : 'font-semibold text-[color:var(--bad)]')}>{r.chain.words}</p>
              {r.looked.length > 0 && <ul aria-label="Your company's checks" className="mt-2 text-sm">{r.looked.map((l, i) => <li key={i} className="break-words"><Plain text={l} /></li>)}</ul>}
              <div className="mt-3 border-t border-[color:var(--line)]">{PARTS.map(([k, name]) => <Part key={k} name={name} lines={r[k]} folded={k === 'read' || r[k].length > 12} />)}</div>
              {r.opened !== null && r.opened.length > 0 && <details className="border-b border-[color:var(--line)] py-3"><summary className={css.blockTop}><span className="font-semibold">Files, emails and pages opened</span><span className="text-[13px] text-[color:var(--soft)]">{r.opened.length}</span></summary><ul className="pt-2.5 text-sm">{r.opened.map((o, i) => <li key={i} className="break-words"><Plain text={o} /></li>)}</ul></details>}
              {r.cut && <p className="pt-3 text-sm">This job was too long to show every step.</p>}
              <p className="pt-3 text-sm text-[color:var(--soft)]">AI models: {costOf(r.cost.all)}</p>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
