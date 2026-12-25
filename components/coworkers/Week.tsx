'use client'

import type { WeekView } from '@/lib/coworkers/week-round'

import { api, type Sent } from './api'
import { LINE, Plain, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

/** What Forge found open when it looked round this week. A line leads only to a place inside Forge. */
export default function Week() {
  const { data, busy, error, act } = useLoad<Sent<WeekView>>('week')
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="mt-4 text-sm text-[color:var(--soft)]">Opening</p>
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">Once a week Forge looks what is still open: questions, things that stand still, answers that did not come.</p>
      <label className="mt-3 flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={data.on} disabled={busy} onChange={(e) => void act(() => api('week', { on: e.target.checked }))} />Tell me once a week what is still open</label>
      <Trouble words={error} />
      <ul aria-label="Still open" className="mt-2 flex flex-col">
        {data.lines.map((l) => <li key={l.key} className={LINE}>{l.kind === 'tip' && <span className={`block ${SOFT}`}>Did you know?</span>}{l.link.startsWith('/dashboard/') ? <a className="block break-words hover:underline" href={l.link}><Plain text={l.text} /></a> : <Plain text={l.text} />}</li>)}
      </ul>
      {data.lines.length === 0 && <p className="mt-4 text-[color:var(--soft)]">Nothing is open.</p>}
    </>
  )
}
