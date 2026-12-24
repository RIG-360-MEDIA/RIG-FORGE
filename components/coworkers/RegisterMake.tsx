import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Column } from '@/lib/coworkers/register-values'

import { api } from './api'
import { SOFT, Trouble, useAct } from './bits'
import css from './coworkers.module.css'

const KIND: Array<[Column['kind'], string]> = [['text', 'Words'], ['number', 'A number'], ['money', 'Money'], ['date', 'A date'], ['yes/no', 'Yes or no'], ['link', 'A web address']]
interface RegisterMakeProps { projects: ReadonlyArray<{ id: string; name: string }>; isAdmin: boolean; onMade: (id: string) => void; onCancel: () => void }

/** A new list. The first column says which row is which, so nothing gets in twice. */
export default function RegisterMake({ projects, isAdmin, onMade, onCancel }: RegisterMakeProps) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState('me')
  const [columns, setColumns] = useState<Array<Column & { at: number }>>([{ at: 0, name: 'Number', kind: 'text', key: true }, { at: 1, name: '', kind: 'text', key: false }])
  const { busy, error, act } = useAct(() => {})
  const set = (at: number, more: Partial<Column>) => setColumns(columns.map((c) => (c.at === at ? { ...c, ...more } : c)))
  const save = () => void act(async () => onMade((await api<{ value: { id: string } }>('registers', { what: 'make', name, scope: scope.startsWith('p:') ? 'project' : scope, projectId: scope.startsWith('p:') ? scope.slice(2) : null, columns: columns.map(({ name: n, kind, key }) => ({ name: n, kind, key })) })).value.id))
  return (
    <form aria-label="New list" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); save() }}>
      <label className={css.label}>Name<input autoFocus required maxLength={100} className={css.field} value={name} placeholder="Tenders 2027" onChange={(e) => setName(e.target.value)} /></label>
      <label className={css.label}>For whom<select className={css.field} value={scope} onChange={(e) => setScope(e.target.value)}><option value="me">Only me</option>{projects.map((p) => <option key={p.id} value={`p:${p.id}`}>Project {p.name}</option>)}<option value="firm">The whole company{isAdmin ? '' : ' (an admin agrees first)'}</option></select></label>
      <fieldset className="flex flex-col gap-2"><legend className="pb-1.5 text-[13px] text-[color:var(--soft)]">Columns</legend>
        {columns.map((c, i) => (
          <span key={c.at} className="flex flex-wrap items-center gap-2">
            <input required maxLength={100} aria-label={`Name of column ${i + 1}`} className={cn(css.field, 'min-w-0 flex-1 basis-40')} value={c.name} onChange={(e) => set(c.at, { name: e.target.value })} />
            <select aria-label={`What is in column ${i + 1}`} className={cn(css.field, 'w-auto')} value={c.kind} onChange={(e) => set(c.at, { kind: e.target.value as Column['kind'] })}>{KIND.map(([id, words]) => <option key={id} value={id}>{words}</option>)}</select>
            {i > 0 && <button type="button" className={cn(css.text, 'text-[13px]')} aria-label={`Take column ${i + 1} away`} onClick={() => setColumns(columns.filter((x) => x.at !== c.at))}>Take away</button>}
          </span>
        ))}
        {columns.length < 60 && <button type="button" className={cn(css.pill, 'self-start')} onClick={() => setColumns([...columns, { at: Math.max(...columns.map((c) => c.at)) + 1, name: '', kind: 'text', key: false }])}>Another column</button>}
      </fieldset>
      <p className={SOFT}>The first column says which row is which, such as a tender number. Two rows never have the same one.</p>
      <Trouble words={error} />
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Make it</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}
