'use client'

import { ChevronRight, Download } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import type { RecordLine } from '@/lib/coworkers/record-view'
import type { Outcome, Starter } from '@/lib/coworkers/record-words'

import { api, saveRecord, type Choices, type Sent } from './api'
import { Plain, useAct } from './bits'
import css from './coworkers.module.css'
import Fill from './Fill'

type Entry = Sent<RecordLine>
interface Page { lines: Entry[]; more: string | null; isAdmin: boolean; people: Choices['projects'] }
interface Ask { firm: boolean; alone: boolean; reads: boolean; outcome: Outcome | ''; from: string; to: string; userId: string; projectId: string }
const OUTCOME: Record<Outcome, string> = { done: 'Done', blocked: 'Blocked', 'not-done': 'Did not happen', open: 'Still open', unsure: 'Not sure', unknown: 'Not known' }
const STARTED: Record<Exclude<Starter, 'person'>, string> = { schedule: 'A repeating job started this.', helper: 'Another coworker started this.', mail: 'An email started this.', reminder: 'A reminder started this.', watch: 'Something that is watched started this.', board: 'A card of a work board started this.', call: 'Another program started this.', check: 'A check started this.', 'not-known': 'It is not known what started this.' }
const dayOf = (at: string): string => new Date(at).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
const timeOf = (at: string): string => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const asked = (a: Ask): Record<string, string> => ({ firm: a.firm ? 'yes' : 'no', alone: a.alone ? 'yes' : 'no', reads: a.reads ? 'yes' : 'no', ...Object.fromEntries((['outcome', 'from', 'to', 'userId', 'projectId'] as const).filter((k) => a[k] !== '').map((k) => [k, a[k]])) })

/** One thing a coworker did or wanted to do. "Why?" is one click away. */
function Entry({ l, firm, onJob }: { l: Entry; firm: boolean; onJob: (id: string) => void }) {
  return (
    <li className="border-b border-[color:var(--line)] py-2.5">
      <details>
        <summary className={css.entry}>
          <span className="min-w-0 flex-1"><span className="block break-words">{/* The person's own line says it all, so the kind is not said twice. */ l.words?.startsWith(l.what) ? <Plain text={l.words} /> : <>{l.what}{l.words && <span className="text-[color:var(--soft)]"> · <Plain text={l.words} /></span>}</>}</span><span className="block text-[13px] text-[color:var(--soft)]">{timeOf(l.at)} · {firm && `${l.who} · `}{l.coworker}{l.alone && ' · nobody was watching'}</span></span>
          <span className={css.outcome} data-outcome={l.outcome}>{OUTCOME[l.outcome]}</span>
          <span className="inline-flex items-center text-[13px] text-[color:var(--soft)]">Why?<ChevronRight size={14} aria-hidden="true" /></span>
        </summary>
        <div className="pt-1.5 text-sm text-[color:var(--soft)]">
          <p>{l.why}{l.saidYes && ` ${l.saidYes} said yes.`}</p>
          <p>{l.startedBy === 'person' ? `${firm ? l.who : 'You'} started this job.` : STARTED[l.startedBy]}{l.project && ` Project: ${l.project}.`}</p>
          {l.goal && <p className="break-words">The job: <Plain text={l.goal} />{l.jobId && <> · <button type="button" className={css.text} onClick={() => onJob(l.jobId!)}>Open it</button></>}</p>}
        </div>
      </details>
    </li>
  )
}

/** Everything coworkers did, wanted to do, or were kept from doing. */
export default function RecordList({ projects, onJob }: { projects: Choices['projects']; onJob: (id: string) => void }) {
  const [ask, setAsk] = useState<Ask>({ firm: false, alone: false, reads: false, outcome: '', from: '', to: '', userId: '', projectId: '' })
  const [people, setPeople] = useState<Page['people']>([])
  const [narrow, setNarrow] = useState(false)
  const [page, setPage] = useState<Page | null>(null)
  const [checked, setChecked] = useState<string | null>(null)
  const { busy, error, act } = useAct(() => {})
  const load = useCallback((a: Ask, before: string | null) => api<Page>(`record?${new URLSearchParams({ ...asked(a), ...(before ? { before } : {}) })}`), [])
  useEffect(() => {
    let over = false
    setPage(null)
    void act(async () => { const p = await load(ask, null); if (!over) { setPage(p); setPeople(p.people) } })
    return () => { over = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `act` is made anew each time; only the question matters
  }, [ask, load])
  const days = (page?.lines ?? []).reduce<Array<{ day: string; lines: Entry[] }>>((out, l) => { const day = dayOf(l.at); const last = out.at(-1); return last?.day === day ? [...out.slice(0, -1), { day, lines: [...last.lines, l] }] : [...out, { day, lines: [l] }] }, [])
  const check = () => void act(async () => { const r = await api<{ ok: true; rows: number } | { ok: false; at: number }>('record/check'); setChecked(r.ok ? `All ${r.rows.toLocaleString('en-IN')} entries fit together. Nothing was changed or taken out.` : `Entry ${r.at} does not fit. Someone changed the record outside Forge. Tell RIG.`) })
  const chip = (on: boolean, name: string, more: Partial<Ask>) => <button type="button" className={css.chip} aria-pressed={on} onClick={() => setAsk({ ...ask, ...more })}>{name}</button>
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="What became of it" className={css.chip} value={ask.outcome} onChange={(e) => setAsk({ ...ask, outcome: e.target.value as Ask['outcome'] })}>
          <option value="">Everything</option>{(['done', 'blocked', 'unsure', 'not-done', 'open'] as const).map((o) => <option key={o} value={o}>{OUTCOME[o]}</option>)}
        </select>
        {chip(ask.alone, 'Nobody was watching', { alone: !ask.alone })}
        {chip(ask.reads, 'Also what was only read', { reads: !ask.reads })}
        {page?.isAdmin && chip(ask.firm, 'Whole company', { firm: !ask.firm, userId: '' })}
        <button type="button" className={css.chip} aria-expanded={narrow} onClick={() => { setNarrow(!narrow); if (narrow) setAsk({ ...ask, from: '', to: '', userId: '', projectId: '' }) }}>{narrow ? 'Any day and project' : 'Day or project'}</button>
      </div>
      {narrow && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className={css.label}>From<input type="date" className={css.field} max={ask.to || undefined} value={ask.from} onChange={(e) => setAsk({ ...ask, from: e.target.value })} /></label>
          <label className={css.label}>To<input type="date" className={css.field} min={ask.from || undefined} value={ask.to} onChange={(e) => setAsk({ ...ask, to: e.target.value })} /></label>
          {projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={ask.projectId} onChange={(e) => setAsk({ ...ask, projectId: e.target.value })}><option value="">All</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          {ask.firm && <label className={css.label}>Person<select className={css.field} value={ask.userId} onChange={(e) => setAsk({ ...ask, userId: e.target.value })}><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        </div>
      )}
      {ask.firm && <p className="mt-3 text-[13px] text-[color:var(--soft)]">You see what kind of thing each person&apos;s coworkers did. The words of their jobs stay with them.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {page?.lines.length === 0 && <p className="mt-6 text-[color:var(--soft)]">Nothing here.</p>}
      {days.map((d) => <section key={d.day} aria-label={d.day} className="mt-6"><h3 className="text-sm font-semibold">{d.day}</h3><ul>{d.lines.map((l) => <Entry key={l.id} l={l} firm={ask.firm} onJob={onJob} />)}</ul></section>)}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {page?.more && <button type="button" className={css.pill} disabled={busy} onClick={() => void act(async () => { const p = await load(ask, page.more); setPage({ ...p, lines: [...page.lines, ...p.lines] }) })}>Show older</button>}
        {(page?.lines.length ?? 0) > 0 && <button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => saveRecord(asked(ask)))}><Download size={15} aria-hidden="true" />Download as a table</button>}
        {page?.isAdmin && <button type="button" className={css.pill} disabled={busy} onClick={check}>Check the record</button>}
      </div>
      {checked && <p role="status" className="mt-3 text-sm">{checked}</p>}
      {page?.isAdmin && <div className="mt-6"><Fill /></div>}
    </>
  )
}
