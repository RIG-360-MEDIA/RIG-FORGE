import type { ReactNode } from 'react'

import { Plain } from './bits'
import css from './coworkers.module.css'
import type { Waits } from './skillWords'

type Trial = NonNullable<Waits['trial']>
const Answer = ({ name, text }: { name: string; text: string | null }): ReactNode => <div className="min-w-0"><h5 className="text-[13px] text-[color:var(--soft)]">{name}</h5><p className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words pt-1" tabIndex={0}>{text === null ? 'Nothing came back.' : <Plain text={text} />}</p></div>

function where(c: Trial['chosen']): string[] {
  const n = c.fits.length
  return [
    n > 0 ? `It would be offered for ${n} of your last ${c.lookedAt} requests.` : `It would be offered for none of your last ${c.lookedAt} requests.`,
    ...c.inTheWay.slice(0, 3).map((x) => `It would push aside "${x.skill}" for: ${x.goal}`),
  ]
}

/** The same old jobs, done with the new steps: the old answer beside the new one. Nothing was sent or changed. */
export default function SkillTrial({ trial }: { trial: Trial }) {
  return (
    <div className={css.block} style={{ maxWidth: 'none', marginTop: 12 }}>
      <p role="status" className="font-medium">{trial.state === 'running' ? 'It is being tried on your old jobs' : trial.state === 'worked' ? 'Tried on your old jobs' : 'The trial did not finish'}</p>
      {trial.runs.map((r) => (
        <section key={r.jobId} aria-label={r.goal} className="mt-3 border-t border-[color:var(--line)] pt-3 text-sm">
          <h4 className="break-words font-medium"><Plain text={r.goal} /></h4>
          {r.ended === 'running' ? <p className="text-[color:var(--soft)]">Working on it</p> : <div className="mt-2 grid gap-4 sm:grid-cols-2"><Answer name="Before" text={r.oldAnswer} /><Answer name="With the new steps" text={r.newAnswer} /></div>}
          {r.held.length > 0 && <div className={css.warn}><p className="font-medium">It would have sent or changed this</p><ul className="list-disc pl-5">{r.held.map((h, i) => <li key={i} className="break-words"><Plain text={h} /></li>)}</ul></div>}
        </section>
      ))}
      <ul className="mt-3 flex flex-col gap-1 text-[13px] text-[color:var(--soft)]">{where(trial.chosen).map((w) => <li key={w} className="break-words"><Plain text={w} /></li>)}</ul>
    </div>
  )
}
