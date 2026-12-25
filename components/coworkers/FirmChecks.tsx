import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { CheckView } from '@/lib/coworkers/firm-checks'
import type { Level, ThingKind } from '@/lib/coworkers/look-over-words'

import { api, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

const KINDS: Array<[ThingKind, string]> = [['word', 'Word files'], ['pdf', 'PDF files'], ['excel', 'Excel files'], ['slides', 'Presentations'], ['answer', 'Written answers']]
const LEVELS: Array<[Level, string]> = [['critical', 'Must never go out like this'], ['high', 'Serious'], ['medium', 'Should be put right'], ['low', 'Good to know']]
interface Draft { /** '' all work, `p:` a project, `c:` a client. */ where: string; name: string; kinds: ThingKind[]; onlyFor: string; level: Level; text: string }
const EMPTY: Draft = { where: '', name: '', kinds: ['word', 'pdf'], onlyFor: '', level: 'medium', text: '' }

/** What the company wants every finished file to have. A second reader looks for it. */
export default function FirmChecks({ projects }: { projects: ReadonlyArray<{ id: string; name: string }> }) {
  const { data, busy, error, act } = useLoad<{ checks: Sent<CheckView>[]; isAdmin: boolean; clients: Array<{ id: string; name: string }> }>('firm-checks')
  const [d, setD] = useState<Draft | null>(null)
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  const add = ({ where, ...x }: Draft) => void act(() => api('firm-checks', { what: 'add', check: { ...x, onlyFor: x.onlyFor.trim() || null, ...(where.startsWith('p:') ? { projectId: where.slice(2) } : where ? { clientId: where.slice(2) } : {}) } })).then((ok) => { if (ok) setD(null) })
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">After a coworker makes a file, a second reader looks for these. You see what it found next to the file.</p>
      <Trouble words={error} />
      {!d && <button type="button" className={cn(css.pill, css.solid, 'mt-5')} onClick={() => setD(EMPTY)}>{data.isAdmin ? 'New check' : 'Suggest a check'}</button>}
      {d && (
        <form aria-label="New check" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); add(d) }}>
          <label className={css.label}>Name<input autoFocus required maxLength={80} className={css.field} value={d.name} placeholder="Offer number" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
          <label className={css.label}>What must be so<textarea required rows={3} maxLength={600} className={css.field} value={d.text} placeholder="The offer number stands on the first page and is the same everywhere." onChange={(e) => setD({ ...d, text: e.target.value })} /></label>
          <fieldset><legend className="pb-1.5 text-[13px] text-[color:var(--soft)]">In</legend><span className={css.chips}>{KINDS.map(([k, name]) => <button key={k} type="button" className={css.chip} aria-pressed={d.kinds.includes(k)} onClick={() => setD({ ...d, kinds: d.kinds.includes(k) ? d.kinds.filter((x) => x !== k) : [...d.kinds, k] })}>{name}</button>)}</span></fieldset>
          {projects.length + data.clients.length > 0 && <label className={css.label}>For<select className={css.field} value={d.where} onChange={(e) => setD({ ...d, where: e.target.value })}><option value="">All work</option>{projects.length > 0 && <optgroup label="One project">{projects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup>}{data.clients.length > 0 && <optgroup label="One client">{data.clients.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>}</select></label>}
          <label className={css.label}>Only for this kind of work (may stay empty)<input maxLength={120} className={css.field} value={d.onlyFor} placeholder="an offer or tender letter" onChange={(e) => setD({ ...d, onlyFor: e.target.value })} /></label>
          <label className={css.label}>How bad is it if not<select className={css.field} value={d.level} onChange={(e) => setD({ ...d, level: e.target.value as Level })}>{LEVELS.map(([l, name]) => <option key={l} value={l}>{name}</option>)}</select></label>
          {!data.isAdmin && <p className={SOFT}>An admin reads it before it counts.</p>}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || d.kinds.length === 0}>{data.isAdmin ? 'Use this check' : 'Suggest it'}</button><button type="button" className={css.pill} onClick={() => setD(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-3">
        {data.checks.map((c) => (
          <li key={c.id} className={LINE}>
            <h3 className="break-words font-semibold"><Plain text={c.name} /></h3>
            <p className="whitespace-pre-wrap break-words text-sm"><Plain text={c.text} /></p>
            <p className={SOFT}>{c.kinds.map((k) => KINDS.find(([id]) => id === k)?.[1]).join(', ')}{c.onlyIn && <> · only for <Plain text={c.onlyIn} /></>}{c.onlyFor && <> · only for <Plain text={c.onlyFor} /></>} · {LEVELS.find(([l]) => l === c.level)?.[1]} · by <Plain text={c.by} /></p>
            {c.status === 'proposed' && (data.isAdmin ? <button type="button" className={cn(css.pill, css.solid, 'my-2')} disabled={busy} onClick={() => void act(() => api('firm-checks', { what: 'accept', id: c.id, hash: c.hash }))}>Use this check</button> : <p className="text-sm font-medium">Waits for an admin</p>)}
            {(data.isAdmin || (c.mine && c.status === 'proposed')) && <span className="block text-[13px]"><Small off={busy} label={`End ${c.name}`} onClick={() => void act(() => api('firm-checks', { what: 'end', id: c.id }))}>{c.status === 'proposed' ? 'Not this one' : 'End'}</Small></span>}
          </li>
        ))}
      </ul>
      {data.checks.length === 0 && !d && <p className="mt-4 text-[color:var(--soft)]">Nothing here yet.</p>}
    </>
  )
}
