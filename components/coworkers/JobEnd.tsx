import { useEffect, useState } from 'react'

import { api, type Job } from './api'
import AgainForm from './AgainForm'
import { howLong } from './bits'
import css from './coworkers.module.css'
import Report from './Report'

const ON_PC = ['pc', 'apps']
export const PUT_BACK = 'Put everything back on my PC that you changed in this job. First show me the list.'
export const SAVE_SKILL = 'Save how you did this as a skill I can use again.'

/** Asked only for a job that is really on the screen: it says yes once for each kind of work. */
function useByItself(job: Job): boolean {
  const [yes, setYes] = useState(false)
  const done = job.status === 'done'
  useEffect(() => { if (done) api<{ byItself: boolean }>(`jobs/${encodeURIComponent(job.id)}/again`).then((r) => { if (r.byItself) setYes(true) }, () => {}) }, [job.id, done])
  return yes && done
}

export interface AfterJob { projects: Array<{ id: string; name: string }>; onJob: (id: string) => void; /** Opens the form of a repeating job with this work. */ onRepeat: (job: Job) => void }

/** Quiet lines under a job that has ended: what it did, and what can come of it. */
export default function JobEnd({ job, onTell, projects, onJob, onRepeat }: AfterJob & { job: Job; onTell: (text: string) => void }) {
  const [report, setReport] = useState(false)
  const [again, setAgain] = useState(false)
  const byItself = useByItself(job)
  const steps = [...job.steps, ...job.team.flatMap((h) => h.steps)]
  const worked = job.steps.length + job.team.length > 1
  const done = job.status === 'done'
  if (steps.length === 0) return null
  return (
    <>
      <p className="mt-1 flex flex-wrap gap-x-4 pl-[15px] text-[13px] text-[color:var(--faint)]">
        {done && !job.plan && job.workedMs >= 1000 && <span className="py-1">Worked {howLong(job.workedMs)}</span>}
        <button type="button" className={css.text} onClick={() => setReport(true)}>Report</button>
        {done && <button type="button" className={css.text} aria-expanded={again} onClick={() => setAgain(!again)}>Do this again</button>}
        {done && worked && <button type="button" className={css.text} onClick={() => onTell(SAVE_SKILL)}>Save this as a skill</button>}
        {steps.some((s) => ON_PC.includes(s.tool) && s.canUndo && !s.undone) && <button type="button" className={css.text} onClick={() => onTell(PUT_BACK)}>Put everything back on my PC</button>}
      </p>
      {byItself && !again && <p className="mt-2 pl-[15px]"><button type="button" className={css.idea} onClick={() => onRepeat(job)}>Do this again by itself?</button></p>}
      {again && <AgainForm jobId={job.id} projects={projects} onJob={onJob} onClose={() => setAgain(false)} />}
      {report && <Report jobId={job.id} onClose={() => setReport(false)} />}
    </>
  )
}
