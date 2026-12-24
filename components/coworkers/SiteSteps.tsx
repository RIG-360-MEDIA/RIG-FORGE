'use client'

import { api } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'

interface Recipe { id: string; site: string; name: string; steps: string[]; needs: string[]; kept: boolean; lastRun: string | null; lastStopped: string | null }

/** Ready steps for a website: a coworker suggests them, and nothing runs before the person has kept them. */
export default function SiteSteps() {
  const { data, busy, error, act } = useLoad<{ recipes: Recipe[] }>('browser/recipes')
  if (!data || data.recipes.length === 0) return <Trouble words={error} />
  const changed = (r: Recipe): boolean => r.lastStopped !== null && (r.lastRun === null || new Date(r.lastStopped) > new Date(r.lastRun))
  const decide = (r: Recipe, keep: boolean) => void act(() => api('browser/recipes', { id: r.id, keep }))
  return (
    <section aria-label="Steps on websites" className="mt-10">
      <h3 className="font-medium">Steps on websites</h3>
      <p className={`mt-1 ${SOFT}`}>With these a coworker is faster the next time. Sending still asks you.</p>
      <ul>
        {[...data.recipes].sort((a, b) => Number(a.kept) - Number(b.kept)).map((r) => (
          <li key={r.id} className={LINE}>
            <p><Plain text={r.name} /> <span className={SOFT}>on <Plain text={r.site} /></span></p>
            {changed(r) ? <p className="mt-1 text-[13px] text-[color:var(--bad)]">The site has changed. These steps may not work any more.</p> : <p className={`mt-1 ${SOFT}`}>{r.kept ? (r.lastRun ? `Last used ${when(r.lastRun)}` : 'Not used yet') : 'A coworker suggests this.'}</p>}
            <details className="mt-1">
              <summary className={css.text}>{r.steps.length === 1 ? 'One step' : `${r.steps.length} steps`}</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{r.steps.map((s, i) => <li key={i}><Plain text={s} /></li>)}</ol>
              {r.needs.length > 0 && <p className={`mt-2 ${SOFT}`}>It needs from you: <Plain text={r.needs.join(', ')} /></p>}
            </details>
            <div className="mt-2 flex gap-4">
              {!r.kept && <Small off={busy} label={`Keep: ${r.name}`} onClick={() => decide(r, true)}>Keep</Small>}
              <Small off={busy} label={r.kept ? `Remove: ${r.name}` : `No, thanks: ${r.name}`} onClick={() => decide(r, false)}>{r.kept ? 'Remove' : 'No, thanks'}</Small>
            </div>
          </li>
        ))}
      </ul>
      <Trouble words={error} />
    </section>
  )
}
