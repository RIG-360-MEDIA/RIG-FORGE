'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { CompareSide, CompareView, Pick } from '@/lib/coworkers/compare'

import { api, type Sent } from './api'
import css from './coworkers.module.css'
import { Problem, rs, useDo } from './modelBits'
import own from './models.module.css'

type View = Sent<CompareView>
const seconds = (s: number): string => (s < 1 ? 'under a second' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`)

function Side({ s, won }: { s: CompareSide; won: boolean }) {
  return (
    <section aria-label={s.name} className={own.side} data-won={won}>
      <span className="flex flex-wrap items-center gap-2"><span className={own.name}>{s.name}</span><span className={own.fine}>{s.inside ? 'In our office' : 'Outside company'}</span></span>
      <div aria-live="polite" className={own.answer}>{s.state === 'done' ? s.answer : s.state === 'stopped' ? <span className="text-[color:var(--soft)]">{s.words}</span> : <span className="text-[color:var(--soft)]">{s.words ?? 'Writing'}{!s.words && <span className={cn(css.dots, 'ml-2')} aria-hidden="true"><span /><span /><span /></span>}</span>}</div>
      {s.state === 'done' && <span className={own.fine}>{s.seconds !== null && seconds(s.seconds)} · {s.rupees === 0 ? 'cost nothing' : `cost ${rs(s.rupees)}`}</span>}
    </section>
  )
}

/** One question to two models. Both only read and write text; nothing is sent, saved or changed. */
export default function Compare() {
  const [models, setModels] = useState<Array<{ id: string; name: string }> | null>(null)
  const [question, setQuestion] = useState('')
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const [now, setNow] = useState<View | null>(null)
  const [before, setBefore] = useState<View[]>([])
  const { busy, error, go } = useDo()
  const load = useCallback(() => api<{ mine: View[] }>('models/compare').then((r) => setBefore(r.mine), () => {}), [])
  useEffect(() => { void load() }, [load])
  // An answer that comes twice must not put back what the person has chosen meanwhile.
  useEffect(() => { let over = false; api<{ models: Array<{ id: string; name: string }> }>('models/usual').then((r) => { if (over) return; setModels(r.models); setLeft(r.models[0]?.id ?? ''); setRight(r.models[1]?.id ?? '') }, () => { if (!over) setModels([]) }); return () => { over = true } }, [])
  const id = now?.id
  const runs = now !== null && (now.left.state === 'working' || now.right.state === 'working')
  const look = useCallback(async (x: string) => setNow(await api<View>(`models/compare?id=${encodeURIComponent(x)}`)), [])
  useEffect(() => { if (!runs || !id) return; const t = setInterval(() => void look(id).catch(() => {}), 1200); return () => clearInterval(t) }, [runs, id, look])

  const ask = () => void go(async () => { const r = await api<{ id: string }>('models/compare', { what: 'ask', question, left, right }); await look(r.id) })
  const pick = (p: Pick) => void go(async () => { await api('models/compare', { what: 'pick', id, pick: p }); await look(id!); await load() })
  const stop = () => void go(async () => { await api('models/compare', { what: 'stop', id }); await look(id!) })
  if (!models) return <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  const choose = (label: string, value: string, set: (v: string) => void) => <label className={css.label}>{label}<select className={css.field} value={value} onChange={(e) => set(e.target.value)}><option value="">Choose</option>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
  if (models.length < 2) return <p className="text-[color:var(--soft)]">You need two models to compare, and there are not two you may use.</p>
  const both = now?.left.state === 'done' && now.right.state === 'done'
  const vote = (p: Pick, words: string) => <button type="button" className={css.pill} aria-pressed={now?.pick === p} disabled={busy} onClick={() => pick(p)}>{words}</button>
  return (
    <section aria-label="Compare two models" className={cn(own.page, 'flex flex-col gap-5')}>
      <form className={cn(css.card, css.wide, 'flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); ask() }}>
        <label className={css.label}>Ask both the same<textarea className={css.field} rows={3} maxLength={8000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="A question, or something to draft" /></label>
        <div className="grid gap-3 sm:grid-cols-2">{choose('First model', left, setLeft)}{choose('Second model', right, setRight)}</div>
        <span className="flex flex-wrap items-center gap-3"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || runs || question.trim() === '' || !left || !right}>Compare</button><span className={own.fine}>They can only read and write text. Nothing is sent or changed.</span></span>
        <Problem words={error} />
      </form>
      {now && (
        <>
          <p className="font-medium [overflow-wrap:anywhere]">{now.question}</p>
          <div className={own.both}><Side s={now.left} won={now.pick === 'left'} /><Side s={now.right} won={now.pick === 'right'} /></div>
          {runs && <span><button type="button" className={css.pill} disabled={busy} onClick={stop}>Stop</button></span>}
          {both && <div role="group" aria-label="Which one is better?" className="flex flex-wrap items-center gap-2"><span className="mr-1">Which one is better?</span><span className={own.pick}>{vote('left', now.left.name)}{vote('right', now.right.name)}{vote('same', 'Both the same')}</span></div>}
          {both && now.pick && <p role="status" className={own.fine}>Noted. An admin sees how often each model won, not what you asked.</p>}
        </>
      )}
      {before.some((v) => v.id !== id) && (
        <section aria-label="Before"><h3 className={own.fine}>Before</h3>
          <ul className={own.list}>{before.filter((v) => v.id !== id).slice(0, 8).map((v) => <li key={v.id}><button type="button" className={own.line} onClick={() => setNow(v)}><span className="min-w-0 flex-1"><span className="block truncate">{v.question}</span><span className={own.fine}>{v.left.name} and {v.right.name}{v.pick && ` · ${v.pick === 'same' ? 'both the same' : `${v[v.pick].name} was better`}`}</span></span></button></li>)}</ul>
        </section>
      )}
    </section>
  )
}
