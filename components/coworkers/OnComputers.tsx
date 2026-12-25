import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Choice } from '@/lib/coworkers/computers'

import { api, type Job } from './api'
import { Plain, Trouble, useAct } from './bits'
import css from './coworkers.module.css'

const ON_ONE = ['pc', 'apps', 'undo', 'forms', 'page']
interface Data { computers: Choice[]; work: Array<{ actionId: string; done: number; of: number }> }
const STATE = { open: '', locked: 'The screen is locked', permission: 'Windows is asking something there', paused: 'You paused it there' } as const
/** Long work is asked for every five seconds, the rest seldom. */
const QUICK_MS = 5000
const SLOW_MS = 20_000

/** Where this job works, how far long work there is, and the way to take another computer. Only for jobs that use one. */
export default function OnComputers({ job }: { job: Job }) {
  const uses = [...job.steps, ...job.team.flatMap((h) => h.steps)].some((s) => ON_ONE.includes(s.tool)) || job.waiting.some((w) => ON_ONE.includes(w.tool))
  const at = `jobs/${encodeURIComponent(job.id)}/computers`
  const [data, setData] = useState<Data | null>(null)
  const [choose, setChoose] = useState(false)
  const [asked, setAsked] = useState(0)
  const { busy, error, act } = useAct(() => setAsked((n) => n + 1))
  useEffect(() => {
    if (!uses) return
    let over = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      const d = document.hidden ? null : await api<Data>(at).catch(() => null)
      if (over) return
      if (d) setData(d)
      timer = setTimeout(() => void ask(), (d?.work.length ?? 0) > 0 ? QUICK_MS : SLOW_MS)
    }
    void ask()
    return () => { over = true; clearTimeout(timer) }
  }, [uses, at, asked])
  if (!data) return null
  const here = data.computers.filter((c) => c.here)
  const work = data.work.at(-1)
  const others = data.computers.some((c) => !c.here && here.some((h) => h.kind === c.kind)) || (here.length === 0 && data.computers.length > 1)
  if (here.length === 0 && !work && !others) return null
  return (
    <div className="mt-2 pl-[15px] text-[13px] text-[color:var(--soft)]">
      <p role="status">
        {here.map((c, i) => <span key={c.name}>{i > 0 && ', '}{i === 0 && 'On '}<Plain text={c.name} />{c.on && STATE[c.state] ? `. ${STATE[c.state]}` : !c.on ? '. It is off' : ''}{c.old && '. Update Forge Helper on this PC'}</span>)}
        {work && `${here.length > 0 ? ' · ' : ''}${work.done} of ${work.of}`}
        {others && <>{(here.length > 0 || work) && ' · '}<button type="button" className={css.text} aria-expanded={choose} onClick={() => setChoose(!choose)}>{here.length > 0 ? 'Use another' : 'Choose a computer'}</button></>}
      </p>
      {choose && <span role="group" aria-label="Which computer" className={cn(css.chips, 'mt-1.5')}>{data.computers.map((c) => <button key={`${c.kind}:${c.name}`} type="button" className={css.chip} aria-pressed={c.here} disabled={busy || c.here} onClick={() => void act(async () => { await api(at, { name: c.name }); setChoose(false) })}>{c.name}{!c.on && ' (off)'}</button>)}</span>}
      <Trouble words={error} />
    </div>
  )
}
