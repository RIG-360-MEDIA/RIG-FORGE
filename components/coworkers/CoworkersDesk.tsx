'use client'

import { ChevronDown, ListTodo, Menu, Square, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { addDevice, api, ApiError, type Choices, type ChosenSkill, type Job, type JobFile, type Line, type Waiting } from './api'
import Composer from './Composer'
import css from './coworkers.module.css'
import Face from './Face'
import { linkTo } from './FileCard'
import Knows from './Knows'
import Limits from './Limits'
import MateForm from './MateForm'
import Repeats from './Repeats'
import SideBar, { isOpen, STATE, type View } from './SideBar'
import Skills from './Skills'
import Talk from './Talk'
import Tools from './Tools'
import WaitCard from './WaitCard'

const REFRESH_MS = 2000
/** Right after the person did something the page looks more often, so the answer is there at once. */
const QUICK_MS = 600
const QUICK_FOR_MS = 8000
const MAX_TEXT = 8000
/** Real first jobs for an office, one tap away. They fill the box; the person still sends them. */
const IDEAS: Record<string, string[]> = {
  w01: ['Fill in the permit form from the project details', 'Find three fire door suppliers and compare them', 'Work out the plot area from these sizes: '],
  w02: ['Fill in this form for me: ', 'Look at this form and tell me what it needs: '],
  w03: ['Find the latest parking rules for my city, with sources', 'Compare three suppliers of: '],
  w04: ['Find the latest site plan in my folders', 'Tidy my drawings folder by project'],
  w05: ['Turn this file into a clean Word document', 'Join these PDFs and add page numbers', 'Make a fee table in Excel from: '],
  w06: ['Which tasks are late, and who has them?', 'How is this project going: ', 'Draft reminders for this week’s deadlines'],
  w07: ['What setback does this plot need: ', 'Check this design against the bylaws: '],
  w08: ['Find a free hour this week with: ', 'Write an email to: ', 'What is in my unread email?'],
  w09: ['Make a proposal like our last resort one, for: ', 'Which proposals are still waiting for an answer?'],
  w11: ['Draft a post about a finished project', 'What are people saying under our latest post?', 'Which posts did best this month?'],
  w10: ['Read the open Word document and list what is missing', 'Put these figures in the open Excel sheet: '],
}

export default function CoworkersDesk() {
  const [choices, setChoices] = useState<Choices | null>(null)
  const [jobs, setJobs] = useState<Line[]>([])
  const [forOthers, setForOthers] = useState<Waiting[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const [mate, setMate] = useState('')
  const [model, setModel] = useState('')
  const [idea, setIdea] = useState<{ text: string } | null>(null)
  const [side, setSide] = useState(false)
  const [view, setView] = useState<View | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [project, setProject] = useState('')
  const [skill, setSkill] = useState<ChosenSkill | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [off, setOff] = useState(false)
  const [planFirst, setPlanFirst] = useState(false)
  const latest = useRef(0)
  const quickUntil = useRef(0)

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
  // The bell in Forge links straight to a job.
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('job'); if (id) setChosen(id) }, [])
  useEffect(() => {
    if (off) return
    let timer: ReturnType<typeof setTimeout>
    let over = false
    const again = async () => {
      if (!document.hidden) await refresh()
      if (!over) timer = setTimeout(() => void again(), Date.now() < quickUntil.current ? QUICK_MS : REFRESH_MS)
    }
    void again()
    return () => { over = true; clearTimeout(timer) }
  }, [refresh, off])

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    let failed: string | null = null
    quickUntil.current = Date.now() + QUICK_FOR_MS
    await fn().catch((e: unknown) => { failed = e instanceof Error ? e.message : 'Something went wrong.' })
    await refresh()
    // After the refresh, which clears old errors: this one must stay readable.
    if (failed) setError(failed)
    return failed === null
  }
  const show = (id: string | null) => { setView(null); setChosen(id); setJob(null); setIdea(null); setSide(false); setError(null) }
  const newDevice = () => void run(async () => { await addDevice(); await loadChoices() })
  const hasDevice = (choices?.devices.length ?? 0) > 0
  const who = choices?.coworkers.find((c) => c.id === mate) ?? choices?.coworkers[0]
  const modelId = model || choices?.models[0]?.id || ''
  const open = job ? isOpen(job.status) : false
  const nameOf = (id: string): string => choices?.coworkers.find((c) => c.id === id)?.name ?? 'A coworker'
  const onFile = (f: JobFile) => { window.location.assign(linkTo(f.id)) }
  const forCards = { hasDevice, nameOf, onDone: () => { quickUntil.current = Date.now() + QUICK_FOR_MS; void refresh() }, onAddDevice: newDevice, onFile }
  const start = (goal: string, files: string[]) => run(async () => { show((await api<{ id: string }>('jobs', { goal, files, coworkerId: who?.id ?? '', modelId, projectId: project || null, skillId: skill?.id ?? null, planFirst })).id); setSkill(null); setPlanFirst(false) })

  if (off) return <p className="p-8 text-text-secondary">Coworkers is not turned on for your company yet.</p>
  return (
    <div className={css.page}>
      <SideBar view={view} onView={(v) => { show(null); setEdit(null); setView(v) }} choices={choices} jobs={jobs} chosen={chosen} mate={who?.id ?? ''} here={job?.coworkerId ?? null} shown={side} onClose={() => setSide(false)} onMate={(id) => { setMate(id); show(null) }} onJob={show} onNew={() => show(null)} />
      <section aria-label={view ? 'Settings' : chosen ? 'Conversation' : 'New job'} className={cn(css.talk, side && css.covered)}>
        <header className="flex items-center justify-between gap-2 px-3 py-3 md:px-4">
          <span className="flex flex-1 lg:invisible"><button type="button" className={css.round} aria-label="Show coworkers and jobs" onClick={() => setSide(true)}><Menu size={18} aria-hidden="true" /></button></span>
          {job && <span className={css.who}><Face id={job.coworkerId} size={24} busy={job.status === 'working'} />{job.coworker}<span className="sr-only">{STATE[job.status] ?? job.status}</span></span>}
          <span className="flex flex-1 justify-end">
            {job && open && <button type="button" className={css.pill} onClick={() => void run(() => api(`jobs/${encodeURIComponent(job.id)}/stop`, {}))}><Square size={12} fill="currentColor" aria-hidden="true" />Stop</button>}
          </span>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {chosen && job && <Talk job={job} open={open} hasDevice={hasDevice} nameOf={nameOf} onFile={onFile} onChanged={forCards.onDone} onAddDevice={newDevice} onSaveSkill={() => void run(() => api(`jobs/${encodeURIComponent(job.id)}/say`, { text: 'Save how you did this as a skill I can use again.', files: [] }))} />}
          {chosen && !job && !error && <p className="p-6 text-center text-sm text-[color:var(--soft)]">Opening</p>}
          {view === 'knows' && <Knows projects={choices?.projects ?? []} />}
          {view === 'skills' && <Skills onMake={(s) => void run(async () => { show((await api<{ id: string }>('jobs', { goal: `Make a skill from what I showed in ${s.place}.`, files: [], coworkerId: choices?.coworkers[0]?.id ?? '', modelId, shownId: s.id })).id) })} onUse={(s) => { show(null); if (s.coworker && choices?.coworkers.some((c) => c.id === s.coworker)) setMate(s.coworker); setSkill(s) }} />}
          {view === 'tools' && <Tools />}
          {view === 'mate' && <MateForm key={edit ?? 'new'} id={edit} onDone={(id) => { void loadChoices().then(() => { show(null); setMate(id ?? mate) }) }} />}
          {view === 'repeats' && choices && <Repeats choices={choices} onJob={show} />}
          {!chosen && !view && (
            <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 px-4 py-8 md:px-6">
              {forOthers.map((w) => <WaitCard key={w.id} card={w} onJob={show} {...forCards} />)}
              {who && (
                <div className={cn('flex flex-col items-center gap-3 text-center', css.come)} key={who.id}>
                  <Face id={who.id} size={88} />
                  <h2 className="text-balance pt-1 text-[2rem] font-medium leading-tight tracking-tight">What should get done?</h2>
                  <p className="text-[color:var(--soft)]">{who.name}. {who.does}.{who.id.startsWith('own-') && <> <button type="button" className={css.text} onClick={() => { setEdit(who.id); setView('mate') }}>Change</button></>}</p>
                  <ul className="flex flex-wrap justify-center gap-2 pt-3">
                    {(IDEAS[who.id] ?? []).map((i) => <li key={i}><button type="button" className={css.idea} onClick={() => setIdea({ text: i })}>{i.replace(/:\s*$/, '…')}</button></li>)}
                  </ul>
                </div>
              )}
              {choices?.models.length === 0 && <p className="text-center text-sm">No AI model is available yet. Ask your admin to turn one on.</p>}
            </div>
          )}
        </div>
        <footer className="mx-auto w-full max-w-[60rem] px-4 pb-3 pt-1 md:px-5">
          {error && <p role="alert" className="pb-2 text-center text-sm text-[color:var(--bad)]">{error}</p>}
          {job && open && <Limits job={job} onChanged={forCards.onDone} />}
          {job && <Composer key={job.id} label={`Message ${job.coworker}`} hint={job.waiting.length > 0 ? 'Answer above, or write what to change' : `Message ${job.coworker}`} max={MAX_TEXT} canHear={choices?.canHear} onSend={(text, files) => run(() => api(`jobs/${encodeURIComponent(job.id)}/say`, { text, files }))} />}
          {!chosen && !view && (
            <>
              {skill && <p className="flex justify-center pb-2"><button type="button" className={css.idea} aria-label={`Without the skill ${skill.name}`} onClick={() => setSkill(null)}>Skill: {skill.name}<X size={14} aria-hidden="true" className="ml-1.5 inline" /></button></p>}
              <Composer key="new" label="What should get done?" hint={who ? `Message ${who.name}` : ''} max={MAX_TEXT} canHear={choices?.canHear} disabled={!modelId} onSend={start} start={idea}>
                <button type="button" className={css.toggle} aria-pressed={planFirst} aria-label="Show me the plan first" title="Show me the plan first" onClick={() => setPlanFirst(!planFirst)}><ListTodo size={16} aria-hidden="true" /><span className="hidden sm:inline">Plan first</span></button>
                {choices && choices.projects.length > 0 && (
                  <span className="relative flex shrink-0">
                    <select aria-label="Project" className={css.model} value={project} onChange={(e) => setProject(e.target.value)}>
                      <option value="">No project</option>
                      {choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2 top-[11px] text-[color:var(--soft)]" />
                  </span>
                )}
                {choices && choices.models.length > 0 && (
                  <span className="relative flex shrink-0">
                    <select aria-label="AI model" className={css.model} value={modelId} onChange={(e) => setModel(e.target.value)}>
                      {choices.models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.private ? ' · stays inside RIG' : ' · outside company'}</option>)}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2 top-[11px] text-[color:var(--soft)]" />
                  </span>
                )}
              </Composer>
              <p className="pt-2 text-center text-xs text-[color:var(--faint)]">Nothing is sent, submitted or deleted until you say yes.</p>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
