import { cn } from '@/components/ui/cn'
import type { ToOpen as Place } from '@/lib/coworkers/to-open'

import { api, type Job, type Sent } from './api'
import { Plain, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

/** The whole address, with the place it leads to in bold. */
function Address({ address, host }: { address: string; host: string }) {
  const i = address.indexOf(host)
  return <span className="break-all">{i < 0 ? address : <>{address.slice(0, i)}<strong>{host}</strong>{address.slice(i + host.length)}</>}</span>
}

function Places({ jobId }: { jobId: string }) {
  const at = `jobs/${encodeURIComponent(jobId)}/to-open`
  const { data, busy, error, act } = useLoad<{ places: Sent<Place>[] }>(at)
  const say = (p: Sent<Place>, opened: boolean) => void act(() => api(at, { actionId: p.actionId, key: p.key, opened }))
  return (
    <>
      {data?.places.map((p) => (
        <section key={`${p.actionId}:${p.key}`} aria-label={`${p.tool} wants you to open a page`} className={cn(css.card, css.come, 'mt-3')}>
          <h2 className="font-semibold"><Plain text={p.tool} /> wants you to open a page</h2>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[color:var(--soft)]">It says: <Plain text={p.message} /></p>
          <p className="mt-3 text-sm"><Address address={p.address} host={p.host} /></p>
          {p.strange && <p className={css.warn}>This address has letters that can look like others. Open it only if you are sure.</p>}
          {p.said !== null
            ? <p className="mt-3 text-sm text-[color:var(--soft)]">{p.said === 'opened' ? 'You opened it.' : 'You did not open it.'}</p>
            : <span className="mt-4 flex flex-wrap items-center gap-2">
                {/^https?:\/\//i.test(p.address) && <a href={p.address} target="_blank" rel="noopener noreferrer nofollow" className={css.pill}>Open it in a new tab</a>}
                <button type="button" className={css.pill} disabled={busy} onClick={() => say(p, true)}>I opened it</button><button type="button" className={css.pill} disabled={busy} onClick={() => say(p, false)}>I will not</button>
              </span>}
        </section>
      ))}
      <Trouble words={error} />
    </>
  )
}

/** A connected tool asks the person to open an address. Forge shows it whole and never opens it by itself. */
export default function ToOpen({ job }: { job: Pick<Job, 'id' | 'steps' | 'team'> }) {
  const asks = [...job.steps, ...job.team.flatMap((h) => h.steps)].filter((s) => s.tool === 'added' && s.reason === 'tool-asks').length
  return asks > 0 ? <Places key={asks} jobId={job.id} /> : null
}
