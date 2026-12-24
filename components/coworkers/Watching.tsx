'use client'

import { cn } from '@/components/ui/cn'

import { api, type Repeat } from './api'
import { LINE, Plain, SOFT, Small, useShowOnce, when, type Loaded } from './bits'
import css from './coworkers.module.css'
import { whyWatch } from './repeatWords'

const WHAT: Record<string, string> = { page: 'Page', folder: 'Folder', mail: 'Emails from' }
const isWatch = (s: Repeat): boolean => s.watch !== null
export const watchesOf = (all: readonly Repeat[]): Repeat[] => all.filter(isWatch)

/** Pages, folders and senders Forge looks at. What stands in the news was written by others, so it is shown as plain words. */
export default function Watching({ list, first, news, onJob }: { list: Loaded<{ schedules: Repeat[] }>; first?: string; news?: boolean; onJob: (id: string) => void }) {
  const { data, busy, act } = list
  const watches = watchesOf(data?.schedules ?? [])
  useShowOnce(first, data !== null)
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">To watch something new, ask a coworker: “Tell me when this page changes.”</p>
      <ul className="mt-2 flex flex-col">
        {watches.map((s) => {
          const w = s.watch!
          const why = whyWatch(s.reason, s.status, s.brokenSince ? { since: when(s.brokenSince), why: s.lastFault } : null)
          return (
            <li key={s.id} id={`at-${s.id}`} className={cn(LINE, 'flex items-start gap-3')}>
              <div className="min-w-0 flex-1">
                <h3 className="break-words font-semibold">{w.title ? <Plain text={w.title} /> : `${WHAT[w.what] ?? ''} ${w.where}`}</h3>
                {w.title && <p className="break-all text-[13px] text-[color:var(--soft)]"><Plain text={w.where} /></p>}
                <p className="text-sm text-[color:var(--soft)]">{s.when}{s.lastAt && ` · last looked ${when(s.lastAt)}`}{w.words.length > 0 && ` · only with: ${w.words.join(', ')}`}</p>
                {w.then === 'job' && <p className={SOFT}>Then it begins: {s.goal}</p>}
                {why && <p className={cn('text-[13px]', s.brokenSince && 'font-medium')}>{why}</p>}
                {s.news.length > 0
                  ? <details open={(news && s.id === first) || undefined}><summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>What was new</summary><ul className="flex flex-col gap-1.5 pt-1.5 text-sm">{s.news.map((n, i) => <li key={i} className="break-words"><span className="text-[color:var(--soft)]">{when(n.at)}: </span><Plain text={n.line} />{n.jobId && <> · <Small onClick={() => onJob(n.jobId!)}>Open the job</Small></>}</li>)}</ul></details>
                  : !why && s.lastAt && <p className={SOFT}>Nothing new so far.</p>}
                <span className="text-[13px]"><Small off={busy} sure="Stop watching this?" onClick={() => void act(() => api('schedules/remove', { id: s.id }))}>Remove</Small></span>
              </div>
              {s.status !== 'ended' && <input type="checkbox" role="switch" aria-label={`Watch: ${w.title ?? w.where}`} className={css.switch} checked={s.status === 'on'} disabled={busy} onChange={(e) => void act(() => api('schedules/turn', { id: s.id, on: e.target.checked }))} />}
            </li>
          )
        })}
      </ul>
      {data && watches.length === 0 && <p className="mt-4 text-[color:var(--soft)]">Nothing is watched yet.</p>}
    </>
  )
}
