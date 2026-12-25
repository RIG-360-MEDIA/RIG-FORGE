'use client'

import { Menu, Square, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { addDevice, api, ApiError, type Choices, type ChosenSkill, type Job, type JobFile, type Line, type Mates, type Switch, type Waiting } from './api'
import Boards from './Boards'
import Composer from './Composer'
import admin from './admin.module.css'
import CostAsk, { costIn, type Costly } from './CostAsk'
import css from './coworkers.module.css'
import Face from './Face'
import { useDeskNote } from './deskNote'
import FileLook from './FileLook'
import HandOvers from './HandOvers'
import JobMenu from './JobMenu'
import JobTitle from './JobTitle'
import Knows from './Knows'
import { useHearLastWords } from './lastWords'
import Limits from './Limits'
import { NOTHING, openedBy, type Opened } from './links'
import MateForm from './MateForm'
import NeedsYou from './NeedsYou'
import Recordings, { MEETING } from './Recordings'
import Offers from './Offers'
import { ModelChange, StandsStill } from './ModelPick'
import { JobOptions, WhenStuck, type Options } from './NewJob'
import type { Part } from '@/lib/coworkers/memory-typed'
import type { Draft } from './repeatDraft'
import Repeats from './Repeats'
import Settings from './Settings'
import Spoken from './Spoken'
import SkillBlanks, { filledIn, stillOpen } from './SkillBlanks'
import SideBar, { isOpen, STATE, type View } from './SideBar'
import Skills from './Skills'
import Stopped from './Stopped'
import Talk from './Talk'
import WaitCard from './WaitCard'
import WakeWhen from './WakeWhen'
import Welcome from './Welcome'

const REFRESH_MS = 2000
/** In another tab it only has to know when to call the person. */
const HIDDEN_MS = 30_000
/** Right after the person did something the page looks more often, so the answer is there at once. */
const QUICK_MS = 600
const QUICK_FOR_MS = 8000
const MAX_TEXT = 8000
/** Real first jobs for an office, one tap away. They fill the box; the person still sends them. */
/** A pair: what the button says, and what it writes. */
const IDEAS: Record<string, Array<string | [string, string]>> = {
  w01: ['Fill in the permit form from the project details', 'Find three fire door suppliers and compare them', 'Work out the plot area from these sizes: '],
  w02: ['Fill in this form for me: ', 'Look at this form and tell me what it needs: '],
  w03: ['Find the latest parking rules for my city, with sources', 'Compare three suppliers of: '],
  w04: ['Find the latest site plan in my folders', 'Tidy my drawings folder by project'],
  w05: ['Turn this file into a clean Word document', 'Join these PDFs and add page numbers', 'Make a fee table in Excel from: '],
  w06: ['Which tasks are late, and who has them?', 'How is this project going: ', 'Draft reminders for this week’s deadlines'],
  w07: ['What setback does this plot need: ', 'Check this design against the bylaws: '],
  w08: [['What is new today?', 'Give me my morning brief.'], 'Find a free hour this week with: ', 'Write an email to: ', 'What is in my unread email?'],
  w09: ['Make a proposal like our last resort one, for: ', 'Which proposals are still waiting for an answer?'],
  w11: ['Draft a post about a finished project', 'What are people saying under our latest post?', 'Which posts did best this month?'],
  w10: ['Read the open Word document and list what is missing', 'Put these figures in the open Excel sheet: '],
}

const ideasOf = (id: string, first: string | null): Array<[string, string]> => [...(first ? [first] : []), ...(IDEAS[id] ?? [])].map((i) => (typeof i === 'string' ? [i, i] : i))

/** The first order for a coworker the person made in a talk. It only fills the box. */
function useFirstTask(id: string | undefined): string | null {
  const [task, setTask] = useState<string | null>(null)
  useEffect(() => {
    setTask(null)
    if (!id?.startsWith('own-')) return
    let over = false
    api<Mates>('mates').then((m) => { if (!over) setTask(m.mine.find((x) => x.id === id)?.firstTask ?? null) }, () => {})
    return () => { over = true }
  }, [id])
  return task
}

export default function CoworkersDesk() {
  const [choices, setChoices] = useState<Choices | null>(null)
  const [jobs, setJobs] = useState<Line[]>([])
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [stopped, setStopped] = useState<Switch[]>([])
  const [look, setLook] = useState<JobFile | null>(null)
  const [at, setAt] = useState<Opened>(NOTHING)
  const [repeat, setRepeat] = useState<Partial<Draft> | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const [mate, setMate] = useState('')
  const [idea, setIdea] = useState<{ text: string } | null>(null)
  const [side, setSide] = useState(false)
  const [view, setView] = useState<View | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [options, setOptions] = useState<Options>({ model: '', strong: '', project: '', planFirst: false })
  const [hold, setHold] = useState(false)
  /** The yes to what a costly job may cost, and how often the server had to ask for it. */
  const [agreed, setAgreed] = useState(false)
  const [asked, setAsked] = useState(0)
  const [costly, setCostly] = useState<Costly | null>(null)
  const [words, setWords] = useState<{ text: string } | null>(null)
  /** The talk that gets "go on when something comes". */
  const [wake, setWake] = useState<string | null>(null)
  const [skill, setSkill] = useState<ChosenSkill | null>(null)
  const [blanks, setBlanks] = useState<Record<string, string>>({})
  /** Why the last press did not work. It stays until the next press: a look at the server must not wipe it. */
  const [error, setError] = useState<string | null>(null)
  useHearLastWords(setError)
  /** Why the page could not look at the server. The next good look ends it. */
  const [lost, setLost] = useState<string | null>(null)
  const [off, setOff] = useState(false)
  const [boards, setBoards] = useState(0)
  /** Counts what was sent to be written down, so its line shows at once. */
  const [spoken, setSpoken] = useState(0)
  const [given, setGiven] = useState<{ id: string; name: string } | null>(null)
  const latest = useRef(0)
  const quickUntil = useRef(0)

  const missed = useRef(0)
  const refresh = useCallback(async () => {
    // Only the newest answer counts, or a slow one could put old text back on the screen.
    const mine = ++latest.current
    try {
      const [all, one] = await Promise.all([api<{ jobs: Line[]; waiting: Waiting[]; off: Switch[] }>('jobs'), chosen ? api<Job>(`jobs/${encodeURIComponent(chosen)}`) : null])
      if (mine !== latest.current) return
      setJobs(all.jobs)
      setWaiting(all.waiting)
      setStopped(all.off)
      setJob(one)
      setLost(null)
      missed.current = 0
    } catch (e) {
      if (mine !== latest.current) return
      if (e instanceof ApiError && e.status === 404 && !chosen) setOff(true)
      const said = e instanceof ApiError && e.status < 500 ? e.message : null
      // One look that fails is mended by the next one, two seconds later. Only the second in a row is worth a word.
      if (++missed.current > 1 || said) setLost(said ?? 'Forge does not answer right now. This page keeps trying.')
    }
  }, [chosen])
  const loadChoices = useCallback(() => {
    api<{ boards: Array<{ state: string }> }>('boards').then((b) => setBoards(b.boards.filter((x) => !['done', 'stopped'].includes(x.state)).length), () => {})
    return api<Choices>('choices').then(setChoices).catch(() => {})
  }, [])

  // Again each time the first page comes back: a step of the first visit may be done by now.
  useEffect(() => { if (!chosen) void loadChoices() }, [chosen, loadChoices])
  // Without them nothing can be sent, so a slow or broken first answer is asked for again.
  useEffect(() => { if (choices || off) return; const t = setInterval(() => void loadChoices(), 5000); return () => clearInterval(t) }, [choices, off, loadChoices])
  // The bell in Forge links straight to a job.
  useEffect(() => {
    const o = openedBy(window.location.search)
    setAt(o)
    if (o.job) setChosen(o.job)
    else if (o.view) setView(o.view)
    // A sign-in is told once; a second look at the page must not tell it again.
    if (o.said) window.history.replaceState(null, '', window.location.pathname)
  }, [])
  useEffect(() => {
    if (off) return
    let timer: ReturnType<typeof setTimeout>
    let over = false
    const again = async () => {
      await refresh()
      if (!over) timer = setTimeout(() => void again(), document.hidden ? HIDDEN_MS : Date.now() < quickUntil.current ? QUICK_MS : REFRESH_MS)
    }
    const back = () => { if (!document.hidden) { clearTimeout(timer); void again() } }
    void again()
    document.addEventListener('visibilitychange', back)
    return () => { over = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [refresh, off])

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    let failed: string | null = null
    quickUntil.current = Date.now() + QUICK_FOR_MS
    setError(null)
    await fn().catch((e: unknown) => { failed = e instanceof Error ? e.message : 'Something went wrong.' })
    if (failed) setError(failed)
    await refresh()
    return failed === null
  }
  /** Where a card or a link leads. */
  const goTo = (to: Opened) => { show(to.job); setAt(to); setView(to.job ? null : to.view) }
  const show = (id: string | null) => {
    // The talk stands in the address: a reload, or a page the phone had put away, comes back to it.
    window.history.replaceState(null, '', id ? `${window.location.pathname}?job=${encodeURIComponent(id)}` : window.location.pathname)
    setView(null); setChosen(id); setJob(null); setIdea(null); setWords(null); setSide(false); setError(null)
  }
  const newDevice = () => void run(async () => { await addDevice(); await loadChoices() })
  const hasDevice = (choices?.devices.length ?? 0) > 0
  const who = choices?.coworkers.find((c) => c.id === mate) ?? choices?.coworkers[0]
  const firstTask = useFirstTask(chosen || view ? undefined : who?.id)
  const open = job ? isOpen(job.status) : false
  const nameOf = useCallback((id: string): string => choices?.coworkers.find((c) => c.id === id)?.name ?? 'A coworker', [choices])
  // Cards of colleagues' jobs have no line in the list, so they show on the first page too.
  const forOthers = useMemo(() => { const own = new Set(jobs.map((j) => j.id)); return waiting.filter((w) => !own.has(w.jobId)) }, [jobs, waiting])
  useDeskNote({ choices, jobs, forOthers, nameOf })
  const needs = waiting.length
  useEffect(() => { document.title = needs > 0 ? `(${needs}) Coworkers` : 'Coworkers' }, [needs])
  const forCards = { hasDevice, nameOf, onDone: () => { quickUntil.current = Date.now() + QUICK_FOR_MS; void refresh() }, onAddDevice: newDevice, onFile: setLook }
  const start = (goal: string, files: string[], _ask = false, parts?: Part[]) => run(async () => { show((await api<{ id: string }>('jobs', { goal, files, ...(agreed ? { mayCost: true } : {}), ...(parts ? { parts } : {}), coworkerId: who?.id ?? '', modelId: options.model || null, projectId: options.project || null, skillId: skill?.id ?? null, ...(skill && skill.fields.length > 0 ? { blanks: filledIn(blanks) } : {}), planFirst: options.planFirst, ...(options.strong ? { strongModelId: options.strong } : {}) }).catch((e: unknown) => { if (costIn(e)) setAsked((n) => n + 1); throw e })).id); setSkill(null); setOptions((o) => ({ ...o, planFirst: false, strong: '' })) })

  /** There is no list of models beside this press, so a cost is asked for by itself. */
  const makeSkill = (s: { place: string; id: string }, mayCost = false): void => void run(async () => {
    setCostly(null)
    const made = await api<{ id: string }>('jobs', { goal: `Make a skill from what I showed in ${s.place}.`, files: [], coworkerId: choices?.coworkers[0]?.id ?? '', modelId: null, shownId: s.id, ...(mayCost ? { mayCost } : {}) }).catch((e: unknown) => {
      const words = costIn(e)
      if (!words) throw e
      setCostly({ words, go: () => makeSkill(s, true) })
      return null
    })
    if (made) show(made.id)
  })

  if (off) return <p className="p-8 text-text-secondary">Coworkers is not turned on for your company yet.</p>
  return (
    <div className={css.page}>
      <SideBar view={view} onView={(v) => { show(null); setEdit(null); setAt(NOTHING); setRepeat(null); setView(v) }} choices={choices} jobs={jobs} needs={needs} boards={boards} chosen={chosen} mate={who?.id ?? ''} here={job?.coworkerId ?? null} shown={side} onClose={() => setSide(false)} onMate={(id) => { setMate(id); show(null) }} onJob={show} onNew={() => show(null)} />
      <section aria-label={view === 'needs' ? 'What needs you' : view === 'boards' ? 'Big work' : view ? 'Settings' : chosen ? 'Conversation' : 'New job'} className={cn(css.talk, side && css.covered)}>
        <header className="flex items-center justify-between gap-2 px-3 py-3 md:px-4">
          <span className="flex flex-1 lg:invisible"><button type="button" className={css.round} aria-label="Show coworkers and jobs" onClick={() => setSide(true)}><Menu size={18} aria-hidden="true" /></button></span>
          {job && <span className={css.who}><Face id={job.coworkerId} size={30} busy={job.status === 'working'} /><span className="flex min-w-0 flex-col"><JobTitle key={job.id} job={job} onChanged={forCards.onDone} /><span className="truncate text-xs font-normal text-[color:var(--soft)]">{job.coworker}<span className="sr-only">. {STATE[job.status] ?? job.status}</span></span></span></span>}
          <span className="flex flex-1 items-center justify-end gap-1.5">
            {job && open && <button type="button" className={css.pill} onClick={() => void run(() => api(`jobs/${encodeURIComponent(job.id)}/stop`, {}))}><Square size={12} fill="currentColor" aria-hidden="true" />Stop</button>}
            {job && <JobMenu key={job.id} onWake={() => setWake(job.id)} onPlace={(tab) => { show(null); setAt({ view: 'settings', job: null, tab, id: job.id }); setView('settings') }} />}
          </span>
        </header>
        <Stopped off={stopped} />
        {choices?.away && <p role="status" className={css.stopped}>Work is standing still for the moment. We are on it.</p>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {chosen && job && <Talk key={job.id} job={job} open={open} hasDevice={hasDevice} onWords={(text) => setWords({ text })} nameOf={nameOf} onFile={setLook} onChanged={forCards.onDone} onAddDevice={newDevice} after={{ projects: choices?.projects ?? [], onJob: show, onRepeat: (j) => { show(null); setAt(NOTHING); setRepeat({ goal: j.goal, coworkerId: j.coworkerId }); setView('repeats') } }} />}
          {chosen && !job && !error && <p className="p-6 text-center text-sm text-[color:var(--soft)]">Opening</p>}
          {view === 'knows' && <Knows key={at.id} projects={choices?.projects ?? []} coworkers={choices?.coworkers ?? []} onJob={show} models={choices?.models ?? []} start={at.tab} first={at.id} />}
          {view === 'boards' && choices && <Boards key={at.id} first={at.id} choices={choices} onJob={show} />}
          {view === 'skills' && costly && <CostAsk costly={costly} onEnd={() => setCostly(null)} />}
          {view === 'skills' && <Skills jobs={jobs} onJob={show} onMake={makeSkill} onUse={(s) => { show(null); if (s.coworker && choices?.coworkers.some((c) => c.id === s.coworker)) setMate(s.coworker); setBlanks({}); setSkill(s) }} />}
          {view === 'needs' && <NeedsYou cards={waiting} first={at.id ?? null} onJob={show} {...forCards} />}
          {view === 'settings' && choices && <Settings key={`${at.tab} ${at.id}`} start={at.tab} said={at.said} jobId={at.id} choices={choices} onChanged={() => { void loadChoices(); void refresh() }} onAddDevice={newDevice} onJob={show} />}
          {view === 'mate' && <MateForm key={edit ?? 'new'} id={edit} onDone={(id) => { void loadChoices().then(() => { show(null); setMate(id ?? mate) }) }} />}
          {view === 'repeats' && choices && <Repeats key={at.id} choices={choices} tab={at.tab} first={at.id} news={at.news} start={repeat} onJob={show} />}
          {!chosen && !view && (
            <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 px-4 py-8 md:px-6">
              <div className={cn(admin.admin, 'empty:hidden')}><HandOvers /></div>
              {forOthers.map((w) => <WaitCard key={w.id} card={w} onJob={show} {...forCards} />)}
              {who && (
                <div className={cn('flex flex-col items-center gap-3 text-center', css.come)} key={who.id}>
                  <Face id={who.id} size={88} />
                  <h2 className="text-balance pt-1 text-[2rem] font-medium leading-tight tracking-tight">What should get done?</h2>
                  <p className="text-[color:var(--soft)]">{who.name}. {who.does}.{who.id.startsWith('own-') && <> <button type="button" className={css.text} onClick={() => { setEdit(who.id); setView('mate') }}>Change</button></>}</p>
                  {!choices?.welcome && <ul className="flex flex-wrap justify-center gap-2 pt-3">
                    {ideasOf(who.id, firstTask).map(([name, text]) => <li key={name}><button type="button" className={css.idea} onClick={() => setIdea({ text })}>{name.replace(/:\s*$/, '…')}</button></li>)}
                  </ul>}
                </div>
              )}
              {choices?.welcome && <Welcome welcome={choices.welcome} onTry={(text) => { setMate(choices.coworkers[0]?.id ?? ''); setIdea({ text }) }} onChanged={loadChoices} />}
              {choices && !choices.welcome && <Offers projects={choices.projects} nameOf={nameOf} onGo={goTo} />}
              {choices?.models.length === 0 && <p className="text-center text-sm">No AI model is available yet. Ask your admin to turn one on.</p>}
            </div>
          )}
        </div>
        <footer className="mx-auto w-full max-w-[60rem] px-4 pb-3 pt-1 md:px-5">
          {(error ?? lost) && <p role="alert" className="pb-2 text-center text-sm text-[color:var(--bad)]">{error ?? lost}</p>}
          {job && wake === job.id && <WakeWhen jobId={job.id} projects={choices?.projects ?? []} isAdmin={choices?.isAdmin ?? false} onClose={() => setWake(null)} />}
          {job && open && <Limits job={job} onChanged={forCards.onDone} />}
          {job && open && job.reason && <div className="pb-2 empty:hidden"><StandsStill key={job.reason} jobId={job.id} reason={job.reason} onChanged={forCards.onDone} /></div>}
          {job && <Composer key={job.id} label={`Message ${job.coworker}`} hint={job.waiting.some((w) => w.kind === 'question') ? 'Answer above, or here' : job.coworker.length > 12 ? 'Write a message' : `Message ${job.coworker}`} max={MAX_TEXT} canHear={choices?.canHear} me={choices?.me} talk={job.id} canAsk={open} start={words} onSend={(text, files, justAsk, parts) => run(() => api(`jobs/${encodeURIComponent(job.id)}/say`, { text, files, justAsk, parts }))} />}
          {job && <div className="flex min-h-9 flex-wrap items-center gap-x-3 pt-1 empty:hidden">{choices?.canHear && <Spoken key={`talk-${job.id}`} job={job} onChanged={forCards.onDone} />}<ModelChange key={job.id} jobId={job.id} onChanged={forCards.onDone} /></div>}
          {!chosen && !view && (
            <>
              {skill && <p className="flex justify-center pb-2"><button type="button" className={css.idea} aria-label={`Without the skill ${skill.name}`} onClick={() => setSkill(null)}>Skill: {skill.name}<X size={14} aria-hidden="true" className="ml-1.5 inline" /></button></p>}
              {skill && <SkillBlanks fields={skill.fields} values={blanks} onChange={setBlanks} />}
              {choices?.canHear && <Recordings again={spoken} onUse={(f) => { setGiven(f); setIdea({ text: MEETING }) }} />}
              <Composer key="new" given={given} onRecording={choices?.canHear ? () => setSpoken((n) => n + 1) : undefined} label="What should get done?" hint={who ? `Message ${who.name}` : ''} max={MAX_TEXT} canHear={choices?.canHear} hold={!choices || hold || stillOpen(skill?.fields ?? [], blanks)} disabled={choices?.models.length === 0} onSend={start} start={idea} me={choices?.me} talk="new">
                {(typed) => choices && who && <JobOptions choices={choices} value={options} coworkerId={who.id} typed={typed} skillId={skill?.id} onHold={setHold} onAgreed={setAgreed} asked={asked} onChange={setOptions} />}
              </Composer>
              <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-2 text-center text-xs text-[color:var(--faint)]">Nothing is sent, submitted or deleted until you say yes.{choices && <WhenStuck choices={choices} value={options} onChange={setOptions} />}{choices && choices.models.length > 0 && <button type="button" className={css.text} onClick={() => { setAt(NOTHING); setView('boards') }}>Too big for one job?</button>}</p>
            </>
          )}
        </footer>
      </section>
      {look && <FileLook key={look.id} file={look} job={job && !view ? { id: job.id, twin: job.files.some((f) => f.id !== look.id && f.name === look.name) } : null} onSent={forCards.onDone} onClose={() => setLook(null)} />}
    </div>
  )
}
