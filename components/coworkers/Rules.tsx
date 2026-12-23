'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { RuleView, Tried } from '@/lib/coworkers/rules'

import { api, confirmed, type Sent } from './api'
import { useAct, when } from './bits'
import css from './coworkers.module.css'

interface Data { rules: Array<Sent<RuleView>>; actions: Array<{ id: string; name: string }>; people: Array<{ id: string; name: string }> }
interface Draft { action: string; userId: string; seniorUserId: string }
const EMPTY: Draft = { action: '', userId: '', seniorUserId: '' }
const asked = (d: Draft) => { const [tool = '', ...action] = d.action.split('.'); return { tool, action: action.join('.'), userId: d.userId || null, seniorUserId: d.seniorUserId } }

/** What the rule would have done, before anyone lives with it. */
function Before({ tried }: { tried: Sent<Tried> }) {
  if (tried.looked === 0) return <p>No coworker has done anything here yet, so there is nothing to compare with.</p>
  return (
    <>
      <p>In the last {tried.looked === 1 ? 'action' : `${tried.looked} actions`} it would have asked <strong className="font-semibold">{tried.asks === 1 ? 'once' : `${tried.asks} times`}</strong>{tried.asks > 0 && tried.new < tried.asks && `, ${tried.new} of them new`}.</p>
      {tried.examples.length > 0 && <p className="text-[13px] text-[color:var(--soft)]">For example: {tried.examples.map((e) => `${e.who}, ${when(e.at)}`).join('; ')}.</p>}
    </>
  )
}

/** For some things a senior must say yes. Rules here can only make coworkers more careful. */
export default function Rules({ hasDevice, onAddDevice }: { hasDevice: boolean; onAddDevice: () => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [tried, setTried] = useState<Sent<Tried> | null>(null)
  const load = useCallback(() => api<Data>('rules').then(setData, () => {}), [])
  const { busy, error, act } = useAct(() => void load())
  useEffect(() => { void load() }, [load])
  const full = draft.action !== '' && draft.seniorUserId !== ''
  useEffect(() => {
    setTried(null)
    if (!full) return
    let over = false
    api<Sent<Tried>>('rules/try', asked(draft)).then((r) => { if (!over) setTried(r) }, () => {})
    return () => { over = true }
  }, [draft, full])
  const save = () => void act(async () => { await api('rules', { rule: asked(draft), check: await confirmed(tried!.shown) }); setDraft(EMPTY) })
  const end = (r: Sent<RuleView>) => void act(async () => api('rules/end', { id: r.id, hash: r.hash, ...(r.kind === 'senior' ? { check: await confirmed({ id: `rule:${r.id}`, hash: r.hash }) } : {}) }))
  const pick = (label: string, key: keyof Draft, first: string, from: Array<{ id: string; name: string }>) => (
    <label className={css.label}>{label}<select className={css.field} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}><option value="">{first}</option>{from.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
  )
  if (!data) return <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">Coworkers always ask before they change, send or delete. Here you can say that for some things a senior must say yes.</p>
      <form className={cn(css.card, css.wide, 'mt-4 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); if (tried) save() }}>
        {pick('When a coworker wants to', 'action', 'Choose', data.actions)}
        <div className="grid gap-3 sm:grid-cols-2">{pick('For', 'userId', 'Everyone', data.people)}{pick('Who must say yes', 'seniorUserId', 'Choose', data.people)}</div>
        <div aria-live="polite" className="text-sm">{tried && <Before tried={tried} />}</div>
        {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}
        <span>{hasDevice ? <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || !tried}>Use this rule</button> : <button type="button" className={cn(css.pill, css.solid)} onClick={onAddDevice}>Add this device first</button>}</span>
      </form>
      <ul className="mt-4">
        {data.rules.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 border-b border-[color:var(--line)] py-3">
            <span className="min-w-0 flex-1"><span className="block font-medium">{r.what}</span><span className="text-[13px] text-[color:var(--soft)]">{r.kind === 'senior' ? `${r.senior} must say yes` : 'Allowed without asking'} · {r.person ?? 'everyone'}{r.until && ` · until ${when(r.until)}`}</span></span>
            <button type="button" className={css.pill} disabled={busy} onClick={() => end(r)}>End this rule</button>
          </li>
        ))}
      </ul>
    </>
  )
}
