'use client'

import Button from '@/components/ui/Button'

import type { Job } from './api'
import YesCard from './YesCard'

const STEP: Record<string, string> = {
  done: 'Done', running: 'Doing it now', waiting: 'Waiting for a yes', approved: 'You said yes', refused: 'Not allowed', rejected: 'You said no', expired: 'Waited too long',
  failed: 'Did not work', unsure: 'Not sure it happened: please check', cancelled: 'Cancelled',
}
export const STATE: Record<string, string> = { queued: 'In line', planning: 'Planning', working: 'Working', waiting: 'Waiting', paused: 'Paused', done: 'Finished', stopped: 'Stopped', failed: 'Could not finish', unsure: 'Please check' }
export const isOpen = (status: string): boolean => ['queued', 'planning', 'working', 'waiting', 'paused'].includes(status)

interface JobPanelProps { job: Job; hasDevice: boolean; onStop: () => void; onChanged: () => void; onAddDevice: () => void }

export default function JobPanel({ job, hasDevice, onStop, onChanged, onAddDevice }: JobPanelProps) {
  return (
    <article className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="whitespace-pre-wrap break-words text-lg font-semibold text-text-primary">{job.goal}</h1>
          <p className="mt-1 text-sm text-text-secondary" aria-live="polite">{STATE[job.status] ?? job.status} · {job.coworker} · {job.model}</p>
        </div>
        {isOpen(job.status) && <Button variant="critical" onClick={onStop}>Stop</Button>}
      </header>
      {job.waiting.map((w) => <YesCard key={w.id} card={w} hasDevice={hasDevice} onDone={onChanged} onAddDevice={onAddDevice} />)}
      {job.answer && (
        <section aria-label="Answer" className="surface-card p-4 md:p-5">
          <p className="whitespace-pre-wrap break-words text-text-primary">{job.answer}</p>
          {job.sawOutsideText && <p className="mt-3 text-xs text-text-muted">Uses text from websites or emails. Check anything important.</p>}
        </section>
      )}
      {!job.answer && job.reason && !isOpen(job.status) && <p role="status" className="surface-card p-4 text-text-primary">{job.reason}</p>}
      {job.steps.length > 0 && (
        <section aria-label="What was done">
          <h2 className="text-sm font-semibold text-text-primary">What was done</h2>
          <ol className="mt-2 divide-y divide-border-default">
            {job.steps.map((s) => (
              <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <span className="min-w-0 break-words text-text-primary">{s.summary.length > 240 ? `${s.summary.slice(0, 240)}…` : s.summary}</span>
                <span className="text-xs text-text-secondary">{s.coworker} · {STEP[s.status] ?? s.status}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {job.steps.length === 0 && isOpen(job.status) && <p className="text-sm text-text-secondary">Starting. You can leave this page; the job goes on.</p>}
    </article>
  )
}
