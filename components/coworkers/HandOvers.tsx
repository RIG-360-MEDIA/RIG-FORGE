'use client'

import { cn } from '@/components/ui/cn'
import type { OfferView } from '@/lib/coworkers/hand-over'

import css from './admin.module.css'
import { ask, Problem, useDo, useLoad, when, type Text } from './admin-bits'

/** Repeating jobs of a colleague who left. Nothing shows when there is none. */
export default function HandOvers() {
  const { data, load } = useLoad<{ offers: Array<Text<OfferView>> }>('hand-overs')
  const { busy, error, run } = useDo(load)
  if (!data || data.offers.length === 0) return error ? <Problem words={error} /> : null
  return (
    <section aria-label="Offered to you" className="mb-8 flex flex-col gap-3">
      {data.offers.map((o) => (
        <div key={o.id} className={css.block}>
          <p className="font-medium">{o.from} left. Will you go on with this repeating job?</p>
          <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{o.goal}</p>
          <p className="mt-1 text-[13px] text-[color:var(--soft)]">{o.when}, with {o.coworker}{o.project ? `, for ${o.project}` : ''}.{o.needsComputer ? ' It needs a computer you linked.' : ''} Answer until {when(o.until)}.</p>
          <ul aria-label="What it works with" className="mt-2 list-disc pl-5 text-sm [overflow-wrap:anywhere]">
            {o.watches && <li>It looks at this page: {o.watches}</li>}
            <li>AI model: {o.model}</li>
            {o.ownCoworker && <li>{o.tools.length > 0 ? `This coworker can use: ${o.tools.join(', ')}` : 'This coworker has no extra tools'}</li>}
          </ul>
          {o.limits.length > 0 && <ul aria-label="What holds for it" className="mt-2 list-disc pl-5 text-sm [overflow-wrap:anywhere]">{o.limits.map((l) => <li key={l}>{l}</li>)}</ul>}
          {o.ownCoworker && <details className="mt-2"><summary className={css.fold}>How this coworker was told to work</summary><p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{o.ownCoworker.instructions}</p></details>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => void run(() => ask('hand-overs', { id: o.id, take: true }))}>Yes, it is mine now</button>
            <button type="button" className={css.pill} disabled={busy} onClick={() => void run(() => ask('hand-overs', { id: o.id, take: false }))}>No, let it end</button>
          </div>
        </div>
      ))}
      <Problem words={error} />
    </section>
  )
}
