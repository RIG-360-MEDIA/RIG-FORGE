'use client'

import { Check, ChevronRight, CircleHelp, Minus, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'

import type { Job } from './api'
import css from './coworkers.module.css'
import { colourOf } from './Face'
import FileCard from './FileCard'
import ReadAloud from './ReadAloud'
import YesCard from './YesCard'

type Step = Job['steps'][number]
type File_ = Job['files'][number]
type Part = { at: string; key: string } & ({ kind: 'said'; role: 'person' | 'coworker' | 'note'; text: string; read: boolean; files: File_[] } | { kind: 'made'; file: File_ } | { kind: 'steps'; steps: Step[] })

const DOING: Record<string, string> = { pictures: 'Looking at a picture', web: 'Searching the web', apps: 'Using a program on your PC', page: 'Reading a page', forms: 'Working on the form', files: 'Going through files', docs: 'Making a document', pdf: 'Working on a PDF', pc: 'Going through your folders', team: 'Working with the team', mail: 'Working on the email', calendar: 'Looking at the calendar', contacts: 'Looking up a contact', drive: 'Looking in Drive', projects: 'Looking at projects', tasks: 'Looking at tasks', people: 'Looking at the team', tickets: 'Looking at tickets', chats: 'Looking at messages', bylaws: 'Reading the bylaws', proposals: 'Working on the proposal', payments: 'Looking at payments', math: 'Working it out' }
const STEP: Record<string, string> = { refused: 'Not allowed', rejected: 'You said no', expired: 'Waited too long', failed: 'Did not work', unsure: 'Not sure it happened: please check', cancelled: 'Cancelled', approved: 'You said OK', running: 'Doing it now' }
const GAP_MS = 60 * 60_000

/** Everything in the order it happened. Steps next to each other become one quiet list. */
function partsOf(job: Job): Part[] {
  const given = (id: string | null) => job.files.filter((f) => f.source === 'person' && f.messageId === id)
  const made = job.files.filter((f) => f.source === 'coworker').map((f): Part => ({ kind: 'made', key: f.id, at: f.at, file: f }))
  const said: Part[] = [{ kind: 'said', key: 'goal', at: job.createdAt, role: 'person', text: job.goal, read: true, files: given(null) }, ...job.messages.map((m): Part => ({ kind: 'said', key: m.id, at: m.at, role: m.role, text: m.text, read: m.read, files: m.role === 'person' ? given(m.id) : [] }))]
  const steps = job.steps.filter((s) => s.status !== 'waiting').map((s): Part => ({ kind: 'steps', key: s.id, at: s.at, steps: [s] }))
  return [...said, ...steps, ...made].map((p, i) => ({ p, i })).sort((a, b) => a.p.at.localeCompare(b.p.at) || a.i - b.i).map((x) => x.p).reduce<Part[]>((all, p) => {
    const last = all[all.length - 1]
    if (p.kind !== 'steps' || last?.kind !== 'steps') return [...all, p]
    return [...all.slice(0, -1), { ...last, steps: [...last.steps, ...p.steps] }]
  }, [])
}

const timeOf = (at: string): string => new Date(at).toLocaleString('en-IN', { weekday: 'long', hour: 'numeric', minute: '2-digit' })

function StepLine({ step }: { step: Step }) {
  const good = step.status === 'done'
  const Icon = good ? Check : step.status === 'running' || step.status === 'approved' ? Minus : step.status === 'unsure' ? CircleHelp : X
  return (
    <li className="flex items-start gap-2 py-0.5 pl-[15px] text-[13px] text-[color:var(--soft)]">
      <Icon size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="min-w-0 break-words">{step.summary.length > 240 ? `${step.summary.slice(0, 240)}…` : step.summary}{!good && STEP[step.status] && <span className="text-[color:var(--ink)]"> · {STEP[step.status]}</span>}</span>
    </li>
  )
}

/** What went fine folds into one quiet line. What did not go as planned always stays in sight. */
function Steps({ steps }: { steps: Step[] }) {
  const fine = steps.filter((s) => s.status === 'done')
  const odd = steps.filter((s) => s.status !== 'done' && s.status !== 'running')
  return (
    <>
      {fine.length > 0 && (
        <details>
          <summary className={css.fold}>{fine.length === 1 ? '1 step done' : `${fine.length} steps done`}<ChevronRight size={13} aria-hidden="true" /></summary>
          <ol aria-label="What was done" className="pb-1 pt-0.5">{fine.map((s) => <StepLine key={s.id} step={s} />)}</ol>
        </details>
      )}
      {odd.length > 0 && <ol aria-label="Not done as asked">{odd.map((s) => <StepLine key={s.id} step={s} />)}</ol>}
    </>
  )
}

interface TalkProps { job: Job; open: boolean; hasDevice: boolean; onChanged: () => void; onAddDevice: () => void; onSaveSkill: () => void }

export default function Talk({ job, open, hasDevice, onChanged, onAddDevice, onSaveSkill }: TalkProps) {
  const parts = partsOf(job)
  const running = [...job.steps].reverse().find((s) => s.status === 'running')
  const end = useRef<HTMLDivElement>(null)
  const count = parts.length + job.waiting.length + job.steps.length
  // Follows new things only when the person is already at the bottom: nobody is pulled away from what they read.
  useEffect(() => {
    const box = end.current?.parentElement?.parentElement
    if (!box || !end.current) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 420) end.current.scrollIntoView({ block: 'end' })
  }, [count])
  const last = (parts[parts.length - 1]?.at ?? job.createdAt)
  let before = ''
  let speaker = ''
  const lines: ReactNode[] = parts.map((p) => {
    const showTime = before === '' || new Date(p.at).getTime() - new Date(before).getTime() > GAP_MS
    before = p.at
    // Close together while one side speaks, a clear gap when it changes.
    const now = p.kind === 'said' ? p.role : 'coworker'
    const gap = showTime ? '' : now === speaker ? 'mt-1' : 'mt-4'
    speaker = now
    return (
      <div key={p.key} className={gap}>
        {showTime && <p className="py-5 text-center text-[13px] text-[color:var(--faint)]">{timeOf(p.at)}</p>}
        {p.kind === 'made' && <div className={cn(css.come, 'flex')}><FileCard id={p.file.id} name={p.file.name} size={p.file.size} /></div>}
        {p.kind === 'steps' && <Steps steps={p.steps} />}
        {p.kind === 'said' && p.role === 'note' && <p role="status" className="text-center text-[13px] text-[color:var(--soft)]">{p.text}</p>}
        {p.kind === 'said' && p.role !== 'note' && (
          <div className={css.come}>
            {p.files.length > 0 && <div className="mb-1 flex flex-wrap justify-end gap-1">{p.files.map((f) => <FileCard key={f.id} id={f.id} name={f.name} size={f.size} gone={f.gone} />)}</div>}
            <p className={cn(css.bubble, p.role === 'person' && css.mine)}><span className="sr-only">{p.role === 'person' ? 'You: ' : `${job.coworker}: `}</span>{p.text}</p>
            {p.role === 'coworker' && <ReadAloud text={p.text} />}
            {!p.read && open && <p className="mt-1 text-right text-xs text-[color:var(--faint)]">Reads this at its next step</p>}
          </div>
        )}
      </div>
    )
  })
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col px-4 pb-5 md:px-5">
      {lines}
      {job.waiting.map((w) => <div key={w.id} className="mt-2"><YesCard card={w} hasDevice={hasDevice} onDone={onChanged} onAddDevice={onAddDevice} /></div>)}
      {open && job.waiting.length === 0 && (
        <p aria-live="polite" className="mt-3 flex items-center gap-2 pl-[15px] text-sm text-[color:var(--soft)]">
          <span className={css.dots} style={{ color: colourOf(running?.coworkerId ?? job.coworkerId) }} aria-hidden="true"><span /><span /><span /></span>
          {job.status === 'queued' ? 'Starting' : running ? DOING[running.tool] ?? 'Working' : 'Thinking'}
        </p>
      )}
      {job.status === 'done' && job.steps.length > 1 && <button type="button" className={cn(css.text, 'ml-[15px] self-start text-[13px]')} onClick={onSaveSkill}>Save this as a skill</button>}
      {job.sawOutsideText && !open && <p className="mt-1.5 pl-[15px] text-xs text-[color:var(--faint)]">Uses text from files, websites or emails. Check anything important.</p>}
      <div ref={end} data-last={last} />
    </div>
  )
}
