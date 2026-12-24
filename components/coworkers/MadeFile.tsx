import type { Job, JobFile } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'
import FileCard from './FileCard'
import { type Look, LookLine } from './Looks'

type Made = NonNullable<NonNullable<Job['steps'][number]['seen']>['made']>

/** Which step made which file: the newest file of a name belongs to the newest step with that name, and so on back. */
export function madeBy(job: Pick<Job, 'steps' | 'team' | 'files'>): Map<string, Made> {
  const steps = [...job.steps, ...job.team.flatMap((h) => h.steps)].filter((s) => s.seen?.made).sort((a, b) => b.at.localeCompare(a.at)).map((s) => s.seen!.made!)
  const out = new Map<string, Made>()
  for (const f of job.files.filter((x) => x.source === 'coworker').sort((a, b) => b.at.localeCompare(a.at))) {
    const i = steps.findIndex((m) => m.name === f.name)
    if (i >= 0) out.set(f.id, steps.splice(i, 1)[0]!)
  }
  return out
}

/** A file a coworker made: what is in it, and what to look at before it is used. */
export default function MadeFile({ file, made, looks, onOpen, onWords }: { file: JobFile; made: Made | undefined; looks: readonly Look[]; onOpen: (f: JobFile) => void; onWords: (text: string) => void }) {
  return (
    <div className={css.come}>
      <div className="flex"><FileCard file={file} onOpen={onOpen} /></div>
      {made && <p className="pl-[3px] pt-1 text-[13px] text-[color:var(--soft)]"><Plain text={made.holds} /></p>}
      {made && made.faults.length > 0 && (
        <div className={css.warn} style={{ maxWidth: '34rem' }}>
          <p className="font-medium">Look at these before you use it</p>
          <ul aria-label={`What to look at in ${file.name}`} className="flex list-disc flex-col gap-1 pl-5">{made.faults.map((f, i) => <li key={i} className="break-words"><Plain text={f} /></li>)}</ul>
        </div>
      )}
      {looks.filter((l) => l.target === file.id).map((l) => <LookLine key={l.id} look={l} onWords={onWords} />)}
    </div>
  )
}
