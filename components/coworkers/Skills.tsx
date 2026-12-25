'use client'

import { Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { MAX_SKILL, MAX_TOPIC, MAX_WHEN } from '@/lib/coworkers/sizes'
import { readSkillFile } from '@/lib/coworkers/skill-file'
import type { BroughtIn } from '@/lib/coworkers/skill-pack'

import { api, type ChosenSkill, type Line, sendBytes, type ShownRow, type SkillLists } from './api'
import { SOFT } from './bits'
import css from './coworkers.module.css'
import Face from './Face'
import { Plain } from './Knows'
import ShownList from './ShownList'
import SiteSteps from './SiteSteps'
import SkillMore from './SkillMore'
import SkillWaits from './SkillWaits'
import { broughtWords, countWords, type ShelfData, type ShelfRow, STATE } from './skillWords'

interface Draft { name: string; useWhen: string; steps: string; /** One line each. */ says: string; old: boolean; scope: 'me' | 'firm' }
const EMPTY: Draft = { name: '', useWhen: '', steps: '', says: '', old: false, scope: 'me' }

/** Ways of working: Forge's, the person's and the company's. Pick one to start a job with it. */
export default function Skills({ jobs, onUse, onMake, onJob }: { jobs: readonly Line[]; onUse: (s: ChosenSkill) => void; onMake: (s: ShownRow) => void; onJob: (id: string) => void }) {
  const [data, setData] = useState<SkillLists | null>(null)
  const [shelf, setShelf] = useState<ShelfData>({ shelf: [], waiting: [] })
  const [more, setMore] = useState<string | null>(null)
  const [brought, setBrought] = useState<BroughtIn[]>([])
  const [words, setWords] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => { const [a, b] = await Promise.all([api<SkillLists>('skills'), api<ShelfData>('shelf')]); setData(a); setShelf(b) }, [])
  useEffect(() => { load().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }, [load])
  const tries = shelf.waiting.some((w) => w.trial?.state === 'running')
  useEffect(() => { if (!tries) return; const t = setInterval(() => { if (!document.hidden) void load().catch(() => {}) }, 6000); return () => clearInterval(t) }, [tries, load])
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    setSaid(null)
    let ok = true
    await fn().catch((e: unknown) => { ok = false; setError(e instanceof Error ? e.message : 'Something went wrong.') })
    await load().catch(() => {})
    setBusy(false)
    return ok
  }
  const change = (id: string, what: 'keep' | 'drop' | 'undo' | 'remove', seen: string) => void act(() => api('skills/change', { id, what, seen }))
  const save = (d: Draft) => act(async () => {
    const r = await api<{ status: string }>('skills', { scope: d.scope, name: d.name, useWhen: d.useWhen, steps: d.steps, ...(d.says.trim() ? { says: d.says.split('\n').map((s) => s.trim()).filter(Boolean) } : {}) })
    setDraft(null)
    if (r.status === 'proposed') setSaid('Sent to your admin. The company can use it once they accept it.')
  })
  const has = (...t: string[]): boolean => words.trim().toLowerCase().split(/\s+/).every((w) => t.join(' ').toLowerCase().includes(w))
  const asked = data?.own.filter((s) => s.status === 'proposed' && s.scope === 'firm') ?? []
  const own = data?.own.filter((s) => s.status === 'kept' && has(s.topic, s.useWhen ?? '')) ?? []
  const forge = data?.forge.filter((s) => has(s.name, s.useWhen)) ?? []
  const rowOf = (id: string): ShelfRow | undefined => shelf.shelf.find((r) => r.id === id)
  /** How it went, and one press to everything else about it. */
  const under = (id: string, mayChange: boolean) => {
    const r = rowOf(id)
    if (!r) return null
    return (
      <>
        <p className={SOFT}>{[STATE[r.state], countWords(r.counts), r.pinned ? 'kept' : r.old && 'not used for two months'].filter(Boolean).join(' · ')}</p>
        <button type="button" className={cn(css.text, 'text-[13px]')} aria-expanded={more === id} aria-label={`How ${r.name} works`} onClick={() => setMore(more === id ? null : id)}>How it works</button>
        {more === id && <SkillMore row={r} mayChange={mayChange} onChanged={() => void load().catch(() => {})} />}
      </>
    )
  }
  const bring = (f: File) => void act(async () => setBrought((await sendBytes<{ skills: BroughtIn[] }>(`shelf/bring?name=${encodeURIComponent(f.name)}`, f)).skills))
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Skills</h2>
      <p className="mt-2 text-sm text-[color:var(--soft)]">Ways of working your coworkers follow. A skill never gives them more access.</p>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {said && <p role="status" className="mt-3 text-sm">{said}</p>}
      {!draft && (
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" className={cn(css.pill, css.solid)} onClick={() => { setSaid(null); setDraft(EMPTY) }}>Write a skill</button>
          <button type="button" className={css.pill} onClick={() => file.current?.click()}>Bring in a file</button>
          <input ref={file} type="file" hidden accept=".md,.txt,.zip" aria-label="Skill file" onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            setBrought([])
            if (/\.zip$/i.test(f.name)) return bring(f)
            if (f.size > 100_000) return setError('This file is too long for a skill.')
            void f.text().then((t) => { const f1 = readSkillFile(t); setDraft({ ...EMPTY, ...f1, says: f1.says.join('\n') }) }, () => setError('This file could not be read.'))
          }} />
        </div>
      )}
      {draft && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save(draft) }}>
          <label className={css.label}>Name<input autoFocus={!draft.old} required readOnly={draft.old} maxLength={MAX_TOPIC} className={css.field} value={draft.name} placeholder="Issue drawings" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className={css.label}>When to use it<input required maxLength={MAX_WHEN} className={css.field} value={draft.useWhen} placeholder="Drawings are ready to go to site" onChange={(e) => setDraft({ ...draft, useWhen: e.target.value })} /></label>
          <label className={css.label}>Steps<textarea required maxLength={MAX_SKILL} rows={9} className={css.field} value={draft.steps} placeholder={'1. Check every revision is newer than the last.\n2. Update the register.\n3. Ask me before sending.'} onChange={(e) => setDraft({ ...draft, steps: e.target.value })} /></label>
          {!draft.old && <label className={css.label}>What people say when they want it, one line each (may stay empty)<textarea rows={2} maxLength={800} className={css.field} value={draft.says} placeholder={'Send out the drawings\nIssue the new set'} onChange={(e) => setDraft({ ...draft, says: e.target.value })} /></label>}
          {!draft.old && <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={draft.scope === 'firm'} onChange={(e) => setDraft({ ...draft, scope: e.target.checked ? 'firm' : 'me' })} />Share with my company{data && !data.isAdmin && ' (an admin checks it first)'}</label>}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setDraft(null)}>Cancel</button></span>
        </form>
      )}
      {brought.length > 0 && <ul role="status" aria-label="What came in" className="mt-3 flex flex-col gap-1 text-sm">{brought.map((b, i) => <li key={i} className="break-words"><Plain text={broughtWords(b)} /></li>)}</ul>}
      {!draft && <ShownList onMake={onMake} />}
      {shelf.waiting.map((w) => <SkillWaits key={w.id} skill={w} jobs={jobs} onDone={load} onJob={onJob} />)}
      {asked.map((s) => (
        <article key={s.id} className={cn(css.card, css.wide, 'mt-4')}>
          <p className="pb-1 text-[13px] text-[color:var(--soft)]">{s.scope === 'firm' ? `${s.by} suggests this for the company` : 'A coworker wrote this down'}{s.fromOutside && '. It had read text from a website, file or email, so check it'}</p>
          <h3 className="font-semibold"><Plain text={s.topic} /></h3>
          <p className="text-sm text-[color:var(--soft)]"><Plain text={s.useWhen ?? ''} /></p>
          <p className="whitespace-pre-wrap break-words pt-2 text-sm"><Plain text={s.text} /></p>
          {s.before !== null && <details className={css.fold}><summary>What it replaces</summary><p className="whitespace-pre-wrap break-words pt-1 text-sm text-[color:var(--soft)]"><Plain text={s.before} /></p></details>}
          {s.canChange ? <span className="mt-3 flex gap-2"><button type="button" className={cn(css.pill, css.solid)} disabled={busy} onClick={() => change(s.id, 'keep', s.text)}>Keep it</button><button type="button" className={css.pill} disabled={busy} onClick={() => change(s.id, 'drop', s.text)}>Throw away</button></span> : <p className="mt-2 text-[13px] text-[color:var(--soft)]">An admin decides.</p>}
        </article>
      ))}
      <label className={cn(css.search, 'mt-6')}><Search size={16} aria-hidden="true" /><input type="search" aria-label="Find a skill" placeholder="Find a skill" value={words} onChange={(e) => setWords(e.target.value)} /></label>
      <ul className="mt-2 flex flex-col">
        {own.map((s) => (
          <li key={s.id} className="flex items-start gap-3 border-b border-[color:var(--line)] py-4">
            <Face id="w01" size={36} />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold"><Plain text={s.topic} /></h3>
              <p className="text-sm text-[color:var(--soft)]"><Plain text={s.useWhen ?? ''} />{s.scope === 'firm' && ' · Company'}</p>
              {under(s.id, s.canChange)}
              {s.canChange && (
                <span className="flex gap-4 text-[13px]">
                  <button type="button" className={css.text} onClick={() => setDraft({ name: s.topic, useWhen: s.useWhen ?? '', steps: s.text, says: '', old: true, scope: s.scope === 'firm' ? 'firm' : 'me' })}>Change</button>
                  {s.canUndo && <button type="button" className={css.text} disabled={busy} onClick={() => change(s.id, 'undo', '')}>Undo last change</button>}
                  <button type="button" className={css.text} disabled={busy} onClick={() => { if (window.confirm(`Delete "${s.topic}" for good?`)) change(s.id, 'remove', '') }}>Delete</button>
                </span>
              )}
            </div>
            <button type="button" className={css.pill} aria-label={`Use ${s.topic}`} onClick={() => onUse({ id: s.id, name: s.topic, coworker: null, fields: rowOf(s.id)?.fields ?? [] })}>Use</button>
          </li>
        ))}
        {forge.map((s) => (
          <li key={s.id} className="flex items-start gap-3 border-b border-[color:var(--line)] py-4">
            <Face id={s.coworker} size={36} />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">{s.name}</h3>
              <p className="text-sm text-[color:var(--soft)]">{s.useWhen}</p>
              {under(s.id, false)}
              <div className="mt-1"><button type="button" className={cn(css.text, 'text-[13px]')} onClick={() => setDraft({ ...EMPTY, name: `${s.name} (mine)`, useWhen: s.useWhen, steps: s.steps })}>Copy and change</button></div>
            </div>
            <button type="button" className={css.pill} aria-label={`Use ${s.name}`} onClick={() => onUse({ id: s.id, name: s.name, coworker: s.coworker, fields: rowOf(s.id)?.fields ?? [] })}>Use</button>
          </li>
        ))}
      </ul>
      {data && own.length + forge.length === 0 && <p className="mt-4 text-[color:var(--soft)]">No skill fits these words.</p>}
      {!draft && <SiteSteps />}
    </div>
  )
}
