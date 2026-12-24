import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { OwnRuleView, OwnTrial } from '@/lib/coworkers/own-rules'

import { api, type Choices, type Sent } from './api'
import { Plain, Small, SOFT, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'

interface Data { rules: Sent<OwnRuleView>[]; things: Array<{ id: string; name: string; folder: boolean }>; folders: string[] }
interface Draft { thing: string; kind: '' | 'project' | 'folder'; place: string }
const EMPTY: Draft = { thing: '', kind: '', place: '' }
/** Null while something is missing. */
export const ruleOf = (d: Draft): { thing: string; place: { kind: 'project' | 'folder'; id: string } | null } | null => (!d.thing || (d.kind !== '' && d.place.trim() === '') ? null : { thing: d.thing, place: d.kind === '' ? null : { kind: d.kind, id: d.place.trim() } })

/** "Always ask me before …". A person's own rules, which only ever add a question. */
export default function OwnRules({ projects }: { projects: Choices['projects'] }) {
  const { data, busy, error, act } = useLoad<Data>('own-rules')
  const [d, setD] = useState<Draft>(EMPTY)
  const [tried, setTried] = useState<Sent<OwnTrial> | null>(null)
  const rule = ruleOf(d)
  const asked = JSON.stringify(rule)
  useEffect(() => {
    setTried(null)
    if (asked === 'null') return
    let over = false
    const t = setTimeout(() => { api<Sent<OwnTrial>>('own-rules', { what: 'try', rule: JSON.parse(asked) as unknown }).then((r) => { if (!over) setTried(r) }, () => {}) }, 400)
    return () => { over = true; clearTimeout(t) }
  }, [asked])
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  const thing = data.things.find((t) => t.id === d.thing)
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">Sending and deleting always ask you anyway. Here you can add more things to be asked about first.</p>
      <form aria-label="Always ask me before" className={cn(css.card, css.wide, 'mt-4 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); if (rule) void act(() => api('own-rules', { what: 'add', rule })).then((ok) => { if (ok) setD(EMPTY) }) }}>
        <label className={css.label}>Always ask me before<select className={css.field} value={d.thing} onChange={(e) => setD({ thing: e.target.value, kind: '', place: '' })}><option value="">Choose</option>{data.things.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {thing && <label className={css.label}>Where<select className={css.field} value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Draft['kind'], place: '' })}><option value="">Everywhere</option>{projects.length > 0 && <option value="project">Only in a project</option>}{thing.folder && <option value="folder">Only in a folder on my PC</option>}</select></label>}
        {d.kind === 'project' && <label className={css.label}>Project<select className={css.field} value={d.place} onChange={(e) => setD({ ...d, place: e.target.value })}><option value="">Choose</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {d.kind === 'folder' && <label className={css.label}>Folder<input list="own-rule-folders" maxLength={240} className={css.field} value={d.place} placeholder="D:\\Tenders" onChange={(e) => setD({ ...d, place: e.target.value })} /><datalist id="own-rule-folders">{data.folders.map((f) => <option key={f} value={f} />)}</datalist></label>}
        {tried && <div role="status" className="text-sm"><p>{tried.words}</p>{tried.examples.length > 0 && <p className={SOFT}>For example: {tried.examples.map((x, i) => <span key={i}>{i > 0 && '; '}<Plain text={x.what} />, {when(x.at)}</span>)}.</p>}</div>}
        <Trouble words={error} />
        <button type="submit" className={cn(css.pill, css.solid, 'self-start')} disabled={busy || !rule}>Always ask me</button>
      </form>
      <ul className="mt-4">{data.rules.map((r) => <li key={r.id} className="flex items-center gap-3 border-b border-[color:var(--line)] py-3"><span className="min-w-0 flex-1"><span className="block break-words font-medium">{r.name}</span><span className={SOFT}>{r.place ? <>{r.place.kind === 'project' ? 'Project' : 'Folder'}: <Plain text={r.place.name} /></> : 'Everywhere'}</span></span><Small off={busy} label={`End: ${r.name}`} onClick={() => void act(() => api('own-rules', { what: 'end', id: r.id }))}>End</Small></li>)}</ul>
    </>
  )
}
