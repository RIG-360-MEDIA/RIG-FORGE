'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import Button from '@/components/ui/Button'
import PageShell from '@/components/ui/PageShell'
import { cn } from '@/components/ui/cn'

import { addDevice, api, ApiError, type Choices, type Job, type Line, type Waiting } from './api'
import JobPanel, { isOpen, STATE } from './JobPanel'
import YesCard from './YesCard'

const REFRESH_MS = 2000

export default function CoworkersDesk() {
  const [choices, setChoices] = useState<Choices | null>(null)
  const [jobs, setJobs] = useState<Line[]>([])
  const [forOthers, setForOthers] = useState<Waiting[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [off, setOff] = useState(false)
  const latest = useRef(0)

  const refresh = useCallback(async () => {
    // Only the newest answer counts, or a slow one could put old text back on the screen.
    const mine = ++latest.current
    try {
      const [all, one] = await Promise.all([api<{ jobs: Line[]; waiting: Waiting[] }>('jobs'), chosen ? api<Job>(`jobs/${encodeURIComponent(chosen)}`) : null])
      if (mine !== latest.current) return
      const own = new Set(all.jobs.map((j) => j.id))
      setJobs(all.jobs)
      setForOthers(all.waiting.filter((w) => !own.has(w.jobId) && !(one?.waiting ?? []).some((x) => x.id === w.id)))
      setJob(one)
      setError(null)
    } catch (e) {
      if (mine !== latest.current) return
      if (e instanceof ApiError && e.status === 404 && !chosen) setOff(true)
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    }
  }, [chosen])
  const loadChoices = useCallback(() => api<Choices>('choices').then(setChoices).catch(() => {}), [])

  useEffect(() => { void loadChoices() }, [loadChoices])
  useEffect(() => {
    if (off) return
    void refresh()
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [refresh, off])

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    }
    await refresh()
  }
  const newDevice = () => void run(async () => { await addDevice(); await loadChoices() })
  const hasDevice = (choices?.devices.length ?? 0) > 0

  if (off) return <PageShell><p className="text-text-secondary">Coworkers is not turned on for your company yet.</p></PageShell>
  return (
    <PageShell className="grid gap-8 lg:grid-cols-[18rem_1fr]">
      <nav aria-label="Jobs" className="flex flex-col gap-3">
        <Button variant="subtle" onClick={() => { setChosen(null); setJob(null) }}>New job</Button>
        <ul className="flex max-h-60 flex-col gap-1 overflow-auto lg:max-h-none">
          {jobs.map((j) => (
            <li key={j.id}>
              <button type="button" onClick={() => { setChosen(j.id); setJob(null) }} aria-current={j.id === chosen}
                className={cn('w-full rounded-card px-3 py-2 text-left hover:bg-surface-raised', j.id === chosen && 'bg-surface-raised')}>
                <span className="line-clamp-2 text-sm text-text-primary">{j.goal}</span>
                <span className={cn('text-xs', j.needsYes > 0 ? 'font-semibold text-text-primary' : 'text-text-secondary')}>{j.needsYes > 0 ? 'Needs your yes' : STATE[j.status] ?? j.status}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-col gap-5">
        {error && <p role="alert" className="text-sm text-status-danger">{error}</p>}
        {!chosen && forOthers.map((w) => <YesCard key={w.id} card={w} hasDevice={hasDevice} onDone={() => void refresh()} onAddDevice={newDevice} />)}
        {!chosen && <StartBox choices={choices} onStart={(b) => run(async () => setChosen((await api<{ id: string }>('jobs', b)).id))} />}
        {chosen && job && <JobPanel job={job} hasDevice={hasDevice} onAddDevice={newDevice} onChanged={() => void refresh()} onStop={() => void run(() => api(`jobs/${encodeURIComponent(chosen)}/stop`, {}))} />}
        {chosen && !job && !error && <p className="text-sm text-text-secondary">Opening</p>}
      </div>
    </PageShell>
  )
}

interface StartBoxProps { choices: Choices | null; onStart: (b: { goal: string; coworkerId: string; modelId: string }) => Promise<void> }

function StartBox({ choices, onStart }: StartBoxProps) {
  const [goal, setGoal] = useState('')
  const [who, setWho] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const coworkerId = who || choices?.coworkers[0]?.id || ''
  const modelId = model || choices?.models[0]?.id || ''
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    await onStart({ goal, coworkerId, modelId })
    setBusy(false)
  }
  const field = 'h-9 rounded-card border border-border-strong bg-surface-raised px-2 text-sm text-text-primary'
  return (
    <form onSubmit={(e) => void submit(e)} className="flex max-w-3xl flex-col gap-4">
      <label htmlFor="goal" className="text-2xl font-semibold text-text-primary">What should get done?</label>
      <textarea id="goal" value={goal} onChange={(e) => setGoal(e.target.value)} rows={5} maxLength={8000} required placeholder="Fill in the permit form for Lotus Court using the details file"
        className="rounded-card border border-border-strong bg-surface-raised p-3 text-text-primary placeholder:text-text-muted" />
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-xs text-text-secondary">Coworker
          <select className={field} value={coworkerId} onChange={(e) => setWho(e.target.value)}>{choices?.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}: {c.does}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">AI model
          <select className={field} value={modelId} onChange={(e) => setModel(e.target.value)}>{choices?.models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.private ? ' (stays inside RIG)' : ' (outside company)'}</option>)}</select>
        </label>
        <Button type="submit" variant="primary" disabled={busy || goal.trim() === '' || !modelId}>Start job</Button>
      </div>
      {choices?.models.length === 0 && <p className="text-sm text-text-secondary">No AI model is available yet. Ask your admin to turn one on.</p>}
      <p className="text-sm text-text-secondary">Nothing is sent, submitted or deleted until you say yes.</p>
    </form>
  )
}
