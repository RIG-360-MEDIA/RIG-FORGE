import { Check } from 'lucide-react'

import type { Job } from './api'
import { Plain } from './bits'

/** What had to be so at the end, each with the step that shows it. The program looked this up; the coworker did not write it. */
export default function ShownBy({ job }: { job: Pick<Job, 'shownBy' | 'steps'> }) {
  const lines = job.shownBy.map((l) => ({ what: l.what, step: job.steps.find((s) => s.key === l.step)?.summary ?? null }))
  if (lines.length === 0) return null
  return (
    <ul aria-label="What shows that it is finished" className="mt-1.5 flex flex-col gap-1 pl-[15px] text-[13px] text-[color:var(--soft)]">
      {lines.map((l, i) => <li key={i} className="flex items-start gap-2"><Check size={14} aria-hidden="true" className="mt-[3px] shrink-0 text-[color:var(--good)]" /><span className="min-w-0 break-words"><span className="text-[color:var(--ink)]"><Plain text={l.what} /></span>{l.step && <> · shown by: <Plain text={l.step} /></>}</span></li>)}
    </ul>
  )
}
