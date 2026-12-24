import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, ApiError, type Choices } from './api'
import { Trouble } from './bits'
import css from './coworkers.module.css'
import { type BoardRow as Row, cardsOf } from './parts'

const row = (key: number): Row => ({ key, title: '', task: '', after: key > 0 })
const MOST = 20

/** The person lays out big work themself. It begins at once, so the button says so. */
export default function BoardMake({ choices, onMade, onCancel }: { choices: Choices; onMade: (id: string) => void; onCancel: () => void }) {
  const [d, setD] = useState({ goal: '', doneWhen: '', coworkerId: choices.coworkers[0]?.id ?? '', projectId: '' })
  const [rows, setRows] = useState<Row[]>([row(0), row(1)])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = (key: number, more: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...more } : r)))
  const save = async () => {
    setBusy(true)
    setError(null)
    try { onMade((await api<{ id: string }>('boards', { what: 'make', goal: d.goal.trim(), doneWhen: d.doneWhen.trim() || null, cards: cardsOf(rows), coworkerId: d.coworkerId, projectId: d.projectId || null })).id) } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong. Nothing was saved.') } finally { setBusy(false) }
  }
  return (
    <form aria-label="Lay out big work" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save() }}>
      <label className={css.label}>What should come out in the end?<textarea autoFocus required rows={2} maxLength={2000} className={css.field} value={d.goal} placeholder="The tender for the school is ready to hand in" onChange={(e) => setD({ ...d, goal: e.target.value })} /></label>
      <label className={css.label}>Finished when (may stay empty)<input maxLength={500} className={css.field} value={d.doneWhen} onChange={(e) => setD({ ...d, doneWhen: e.target.value })} /></label>
      <span className="grid gap-3 sm:grid-cols-2">
        <label className={css.label}>Who<select className={css.field} value={d.coworkerId} onChange={(e) => setD({ ...d, coworkerId: e.target.value })}>{choices.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {choices.projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={d.projectId} onChange={(e) => setD({ ...d, projectId: e.target.value })}><option value="">No project</option>{choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      </span>
      <ol className="flex flex-col gap-4">
        {rows.map((r, i) => (
          <li key={r.key} className="flex flex-col gap-2 border-t border-[color:var(--line)] pt-4">
            <label className={css.label}>Part {i + 1}<input required maxLength={120} className={css.field} value={r.title} placeholder={['Read the tender papers', 'List what we must hand in'][i] ?? 'Name'} onChange={(e) => change(r.key, { title: e.target.value })} /></label>
            <textarea aria-label={`What has to be done in part ${i + 1}`} required rows={2} maxLength={4000} className={css.field} value={r.task} placeholder="What has to be done" onChange={(e) => change(r.key, { task: e.target.value })} />
            <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
              {i > 0 ? <label className="flex items-center gap-3"><input type="checkbox" role="switch" className={css.switch} checked={r.after} onChange={(e) => change(r.key, { after: e.target.checked })} />Only after part {i}</label> : <span />}
              {rows.length > 1 && <button type="button" className={cn(css.text, 'text-[13px]')} aria-label={`Take away part ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Take away</button>}
            </span>
          </li>
        ))}
      </ol>
      {rows.length < MOST && <button type="button" className={cn(css.pill, 'self-start')} onClick={() => setRows([...rows, row(Math.max(...rows.map((r) => r.key)) + 1)])}>Another part</button>}
      <Trouble words={error} />
      <span className="flex flex-wrap gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Start this work</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}
