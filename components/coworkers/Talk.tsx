'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'

import { AnswerText, UnderAnswer } from './Answer'
import { answerParts } from './answerParts'
import { api, type Helper, type Job, type JobFile, type Waiting } from './api'
import Beside from './Beside'
import { useAct } from './bits'
import css from './coworkers.module.css'
import Ended from './Ended'
import FileCard from './FileCard'
import JobEnd, { type AfterJob } from './JobEnd'
import Jump from './Jump'
import Learned from './Learned'
import LiveView from './LiveView'
import { type Look, LookLine, useLooks } from './Looks'
import MadeFile from './MadeFile'
import { madeBy, scannedIn } from './parts'
import Now from './Now'
import OnComputers from './OnComputers'
import { PlanBlock } from './Plan'
import ReadAloud from './ReadAloud'
import ShownBy from './ShownBy'
import Steps, { type StepItem } from './Steps'
import Team from './Team'
import Thumbs from './Thumbs'
import UsedMemory from './UsedMemory'
import ToOpen from './ToOpen'
import { notTyped } from './typed'
import WaitCard from './WaitCard'

type Message = Job['messages'][number]
type Part = { at: string; key: string } & (
  | { kind: 'said'; message: Pick<Message, 'id' | 'role' | 'text' | 'read' | 'by' | 'canTakeBack'>; files: JobFile[] }
  | { kind: 'made'; file: JobFile }
  | { kind: 'steps'; items: StepItem[] }
  | { kind: 'plan' }
  | { kind: 'beside'; aside: Job['asides'][number] }
  | { kind: 'learned'; note: Job['learned'][number] }
  | { kind: 'team'; helpers: Helper[] })

const GAP_MS = 60 * 60_000

/** Two parts next to each other that belong together become one. */
function joined(a: Part | undefined, b: Part): Part | null {
  if (a?.kind === 'steps' && b.kind === 'steps') return { ...a, items: [...a.items, ...b.items] }
  if (a?.kind === 'team' && b.kind === 'team') return { ...a, helpers: [...a.helpers, ...b.helpers] }
  return null
}

/** Everything in the order it happened. */
function partsOf(job: Job): Part[] {
  const given = (id: string | null) => job.files.filter((f) => f.source === 'person' && f.messageId === id)
  const all: Part[] = [
    { kind: 'said', key: 'goal', at: job.createdAt, message: { id: 'goal', role: 'person', text: job.goal, read: true, by: null, canTakeBack: false }, files: given(null) },
    ...job.messages.map((m): Part => (m.beside ? { kind: 'steps', key: m.id, at: m.at, items: [{ aside: m.text, key: m.id }] } : { kind: 'said', key: m.id, at: m.at, message: m, files: m.role === 'person' ? given(m.id) : [] })),
    ...job.asides.map((a): Part => ({ kind: 'beside', key: a.id, at: a.at, aside: a })),
    ...job.learned.map((n): Part => ({ kind: 'learned', key: n.id, at: n.at, note: n })),
    ...(job.plan && job.planAt ? [{ kind: 'plan' as const, key: 'plan', at: job.planAt }] : []),
    ...job.steps.filter((s) => s.status !== 'waiting').map((s): Part => ({ kind: 'steps', key: s.id, at: s.at, items: [{ step: s }] })),
    ...job.team.filter((h) => h.parentId === job.id).map((h): Part => ({ kind: 'team', key: h.id, at: h.at, helpers: [h] })),
    // Corrections made in one go show as one file: the last. What the person already had before they wrote again stays.
    ...job.files.filter((f) => f.source === 'coworker' && !job.files.some((x) => x.source === 'coworker' && x.name === f.name && x.at > f.at && !job.messages.some((m) => m.role === 'person' && m.at > f.at && m.at < x.at))).map((f): Part => ({ kind: 'made', key: f.id, at: f.at, file: f })),
  ]
  return all.map((p, i) => ({ p, i })).sort((a, b) => a.p.at.localeCompare(b.p.at) || a.i - b.i).reduce<Part[]>((out, { p }) => {
    const one = joined(out.at(-1), p)
    return one ? [...out.slice(0, -1), one] : [...out, p]
  }, [])
}

const timeOf = (at: string): string => new Date(at).toLocaleString('en-IN', { weekday: 'long', hour: 'numeric', minute: '2-digit' })

/** `last`: the newest answer. Thumbs stand there, and where the person already gave one. */
function Said({ part, job, open, last, looks, onWords, onFile, onTakeBack, onChanged }: { part: Extract<Part, { kind: 'said' }>; job: Job; open: boolean; last: boolean; looks: readonly Look[]; onWords: (text: string) => void; onFile: (f: JobFile) => void; onTakeBack: (id: string) => void; onChanged: () => void }) {
  const { message: m, files } = part
  const scans = useMemo(() => scannedIn(job), [job])
  const answer = useMemo(() => (m.role === 'coworker' ? answerParts(m.text) : null), [m.role, m.text])
  const mark = job.marks.find((x) => x.messageId === m.id) ?? null
  if (m.role === 'note') return <p role="status" className="text-center text-[13px] text-[color:var(--soft)]">{m.text}</p>
  return (
    <div className={css.come}>
      {files.length > 0 && <div className="mb-1 flex flex-wrap justify-end gap-1">{files.map((f) => <FileCard key={f.id} file={f} scan={scans.has(f.name)} onOpen={onFile} />)}</div>}
      {m.by && <p className="pb-1 pl-[15px] text-xs text-[color:var(--faint)]" aria-hidden="true">{m.by.name}</p>}
      <p className={cn(css.bubble, m.role === 'person' && css.mine)}><span className="sr-only">{m.role === 'person' ? 'You: ' : `${m.by?.name ?? job.coworker}: `}</span>{answer ? <AnswerText id={m.id} parts={answer} /> : m.text}</p>
      {answer && <UnderAnswer id={m.id} parts={answer} />}
      {looks.filter((l) => l.target === m.id).map((l) => <LookLine key={l.id} look={l} onWords={onWords} />)}
      {m.role === 'coworker' && <ReadAloud text={answer?.text ?? m.text} />}
      {last && <ShownBy job={job} />}
      {(mark || last) && <Thumbs jobId={job.id} messageId={m.id} mark={mark} onChanged={onChanged} />}
      {!m.read && open && <p className="mt-1 text-right text-xs text-[color:var(--faint)]">Reads this at its next step{m.canTakeBack && <> · <button type="button" className={css.text} onClick={() => onTakeBack(m.id)}>Take back</button></>}</p>}
    </div>
  )
}

const ANSWER = 'answer:'
const JUMP: Record<Waiting['kind'], string> = { yes: 'Needs your OK', question: 'Has a question', help: 'Needs you', plan: 'Shows you its plan' }

interface TalkProps { job: Job; open: boolean; hasDevice: boolean; /** Words that go back into the box. */ onWords: (text: string) => void; nameOf: (id: string) => string; onChanged: () => void; onAddDevice: () => void; onFile: (f: JobFile) => void; after: AfterJob }

export default function Talk({ job, open, hasDevice, onWords, nameOf, onChanged, onAddDevice, onFile, after }: TalkProps) {
  const parts = partsOf(job)
  const made = madeBy(job)
  const looks = useLooks(job.files.some((f) => f.source === 'coworker') || job.status === 'done' ? job.id : null, `${job.status}:${job.files.length}`)
  const { error, act } = useAct(onChanged)
  const at = `jobs/${encodeURIComponent(job.id)}`
  const tell = (text: string) => void act(() => api(`${at}/say`, { text, files: [], askThem: true, ...notTyped(text) }))
  const takeBack = (id: string) => void act(async () => (id.startsWith(ANSWER) ? api('answer/back', { job: job.id, id: id.slice(ANSWER.length) }) : onWords((await api<{ text: string }>(`${at}/take-back`, { message: id })).text)))
  // Only what the coworker said itself has an id of its own; a question and words beside a step have a made-up one.
  const lastAnswer = open ? undefined : job.messages.findLast((m) => m.role === 'coworker' && !m.id.includes(':'))?.id
  const end = useRef<HTMLDivElement>(null)
  const [asked, setAsked] = useState<string | null>(null)
  const onAsked = (card: string) => { setAsked(card); onChanged() }
  // The card the person just asked for comes to them, wherever they are in the talk.
  useEffect(() => {
    const card = asked && job.waiting.some((w) => w.id === asked) ? document.getElementById(`card-${asked}`) : null
    if (!card) return
    card.scrollIntoView({ block: 'center' })
    card.focus({ preventScroll: true })
    setAsked(null)
  }, [asked, job.waiting])
  const count = parts.length + job.waiting.length + job.steps.length + job.team.length + (job.ended ? 1 : 0)
  // Follows new things only when the person is already at the bottom: nobody is pulled away from what they read.
  useEffect(() => {
    const box = end.current?.parentElement?.parentElement
    if (!box || !end.current) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 420) end.current.scrollIntoView({ block: 'end' })
  }, [count])
  let before = ''
  let speaker = ''
  const lines: ReactNode[] = parts.map((p) => {
    const showTime = before === '' || new Date(p.at).getTime() - new Date(before).getTime() > GAP_MS
    before = p.at
    // Close together while one side speaks, a clear gap when it changes and around the plan and the team.
    const block = p.kind === 'plan' || p.kind === 'team' || p.kind === 'beside' || p.kind === 'learned'
    const now = p.kind === 'said' ? p.message.role : block ? p.kind : 'coworker'
    const gap = showTime ? '' : now === speaker ? 'mt-1' : block || ['plan', 'team', 'beside', 'learned'].includes(speaker) ? 'mt-3' : 'mt-4'
    speaker = now
    return (
      <div key={p.key} className={gap}>
        {showTime && <p className="py-5 text-center text-[13px] text-[color:var(--faint)]">{timeOf(p.at)}</p>}
        {p.kind === 'made' && <MadeFile file={p.file} made={made.get(p.file.id)} looks={looks} onOpen={onFile} onWords={onWords} />}
        {p.kind === 'steps' && <Steps items={p.items} onAsked={onAsked} onTell={tell} />}
        {p.kind === 'plan' && job.plan && <PlanBlock plan={job.plan} open={open} workedMs={job.workedMs} nameOf={nameOf} onAgain={(n, what) => tell(`Do step ${n} of the plan again: ${what}`)} />}
        {p.kind === 'beside' && <Beside aside={p.aside} coworker={job.coworker} open={open} onAskThem={tell} />}
        {p.kind === 'learned' && <Learned jobId={job.id} note={p.note} onChanged={onChanged} />}
        {p.kind === 'team' && <Team helpers={p.helpers} all={job.team} lead={job.coworker} jobId={job.id} onChanged={onChanged} onAsked={onAsked} />}
        {p.kind === 'said' && <Said part={p} job={job} open={open} last={p.message.id === lastAnswer} looks={looks} onWords={onWords} onFile={onFile} onTakeBack={takeBack} onChanged={onChanged} />}
      </div>
    )
  })
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col px-4 pb-5 md:px-5">
      {lines}
      {open && <LiveView job={job} asksHelp={job.waiting.some((w) => w.kind === 'help')} />}
      {job.waiting.map((w) => <div key={w.id} className="mt-3"><WaitCard card={w} hasDevice={hasDevice} nameOf={nameOf} onDone={onChanged} onAddDevice={onAddDevice} onFile={onFile} /></div>)}
      <ToOpen job={job} />
      {job.replies.length > 0 && <div role="group" aria-label="You could say" className={cn(css.come, 'mt-3 flex flex-wrap gap-2')}>{job.replies.map((r) => <button key={r} type="button" className={css.idea} onClick={() => tell(r)}>{r}</button>)}</div>}
      {job.ended && <div className="mt-3"><Ended key={job.ended.why} job={job} onChanged={onChanged} /></div>}
      {error && <p role="alert" className="mt-3 pl-[15px] text-sm text-[color:var(--bad)]">{error}</p>}
      {open && <Now job={job} />}
      {open && <OnComputers job={job} />}
      {!open && <UsedMemory job={job} />}
      {!open && <JobEnd job={job} onTell={tell} {...after} />}
      {job.sawOutsideText && !open && <p className="mt-1.5 pl-[15px] text-xs text-[color:var(--faint)]">Uses text from files, websites or emails. Check anything important.</p>}
      <Jump id={job.waiting[0] ? `card-${job.waiting[0].id}` : null} words={job.waiting[0] ? JUMP[job.waiting[0].kind] : ''} />
      <div ref={end} />
    </div>
  )
}
