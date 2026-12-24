import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { LookView } from '@/lib/coworkers/firm-checks'

import { api, type Sent } from './api'
import { Plain } from './bits'
import css from './coworkers.module.css'

export type Look = Sent<LookView>
const AGAIN_MS = 5000
/** The reader begins a little after a job has come to rest, so the page looks again for some minutes. */
const LATER_MS = 20_000
const TIMES = 9

/** What the reader with the firm's checks said about this job. `when`: a new value asks again. */
export function useLooks(jobId: string | null, when: string): Look[] {
  const [looks, setLooks] = useState<Look[]>([])
  useEffect(() => {
    if (jobId === null) return
    let over = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async (left: number) => {
      const r = await api<{ looks: Look[] }>(`jobs/${encodeURIComponent(jobId)}/looks`).catch(() => null)
      if (over) return
      if (r) setLooks(r.looks)
      const reads = r?.looks.some((l) => l.state === 'reading')
      if (reads || left > 0) timer = setTimeout(() => void ask(reads ? left : left - 1), reads ? AGAIN_MS : LATER_MS)
    }
    void ask(TIMES)
    return () => { over = true; clearTimeout(timer) }
  }, [jobId, when])
  return looks
}

const STATE = { fits: 'Fits', faults: 'Does not fit', missing: 'Something may be missing', other: 'Is not for this', 'cannot-tell': 'Could not be told. Please look yourself.', 'not-known': 'Could not be told. Please look yourself.' } as const

/** One line; the checks open on a press. The quotes come from the work itself, so they are only text. */
export function LookLine({ look, onWords }: { look: Look; onWords?: (text: string) => void }) {
  const bad = look.state === 'ready' && look.checks.some((c) => c.state === 'faults' || c.state === 'missing')
  const line = <>Your company&apos;s checks: {look.words}</>
  if (look.checks.length === 0) return <p role={look.state === 'reading' ? 'status' : undefined} className="pl-[3px] pt-1 text-[13px] text-[color:var(--soft)]">{line}</p>
  return (
    <details className={cn('mt-1.5 max-w-[34rem] text-[13px]', bad ? css.warn : 'pl-[3px]')} open={bad}>
      <summary className="cursor-pointer">{line}</summary>
      <ul aria-label="The checks" className="flex flex-col gap-2 pt-2">
        {look.checks.map((c) => (
          <li key={c.id} className="break-words">
            <span className="font-medium"><Plain text={c.name} /></span> · {STATE[c.state]}
            {c.faults.map((f, i) => <span key={i} className="block">{f.place && <><Plain text={f.place} />: </>}&ldquo;<Plain text={f.quote} />&rdquo; <Plain text={f.why} />{f.other && <span className="block text-[color:var(--soft)]">In <Plain text={f.other.name} />{f.other.place && <>, <Plain text={f.other.place} /></>}: &ldquo;<Plain text={f.other.quote} />&rdquo;</span>}</span>)}
            {c.missing && <span className="block">The reader did not find: <Plain text={c.missing} /></span>}
          </li>
        ))}
      </ul>
      {look.papers.length > 0 && <p className="pt-2 text-[color:var(--soft)]">Compared with: <Plain text={look.papers.join(', ')} /></p>}
      {look.ask && onWords && <button type="button" className={cn(css.pill, 'mt-2.5')} onClick={() => onWords(look.ask!)}>Ask to put it right</button>}
    </details>
  )
}
