'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { FirmMoney, MyMoney, Purse } from '@/lib/coworkers/money-page'

import { api, type Sent } from './api'
import css from './coworkers.module.css'
import { amount, day, Problem, rs, useDo } from './modelBits'
import own from './models.module.css'

export interface Money { mine: Sent<MyMoney>; firm: Sent<FirmMoney> | null }

/** How much of a limit is used, in words and as a bar. */
function Used({ p, label, none }: { p: Purse; label: string; none: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-medium">{label}</span><span className="text-sm text-[color:var(--soft)]">{p.limit === null ? `${rs(p.used)} used. ${none}` : `${rs(p.used)} of ${rs(p.limit)} used`}</span></span>
      {p.limit !== null && <div className={own.meter} data-near={p.near} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={p.limit} aria-valuenow={Math.min(p.used, p.limit)}><span style={{ width: `${p.limit === 0 ? 100 : Math.min(100, (p.used / p.limit) * 100)}%` }} /></div>}
    </div>
  )
}

/** One amount with its own Save. Empty: no limit. */
export function Limit({ label, value, empty, onSave }: { label: string; value: number | null; /** What it means when nothing stands there. */ empty: string; onSave: (rupees: number | null) => Promise<unknown> }) {
  const [text, setText] = useState(value === null ? '' : String(value))
  const { busy, error, go } = useDo()
  const same = text.trim() === (value === null ? '' : String(value))
  return (
    <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); void go(async () => { await onSave(text.trim() === '' ? null : amount(text)) }) }}>
      <label className={css.label}>{label}
        <span className="flex items-center gap-2"><span aria-hidden="true">₹</span><input className={cn(css.field, own.amount)} inputMode="decimal" autoComplete="off" placeholder="No limit" value={text} onChange={(e) => setText(e.target.value)} />{!same && <button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button>}</span>
      </label>
      {text.trim() === '' && <span className={own.fine}>{empty}</span>}
      <Problem words={error} />
    </form>
  )
}

function Ask({ a, onDone }: { a: Sent<FirmMoney>['asks'][number]; onDone: () => void }) {
  const [text, setText] = useState('')
  const { busy, error, go } = useDo()
  const answer = (typed: string | null) => void go(async () => { await api('models/money', { what: 'answer', id: a.id, rupees: typed === null ? null : amount(typed) }); onDone() })
  const what = a.scope === 'firm' ? 'the whole firm' : a.scope === 'user' ? `${a.name}, each month` : 'this job'
  return (
    <li className={own.note}>
      <span><span className="font-medium">{a.name}</span> asks for more money for a job of {a.coworker}. {a.words && `“${a.words}”`}</span>
      <span className={own.fine}>Used: {rs(a.used)} of {rs(a.limit)} for {what}.</span>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); answer(text) }}>
        <label className={css.label}>New limit for {what}<span className="flex items-center gap-2"><span aria-hidden="true">₹</span><input className={cn(css.field, own.amount)} inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} /></span></label>
        <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || text.trim() === ''}>Allow</button>
        <button type="button" className={css.pill} disabled={busy} onClick={() => answer(null)}>No</button>
      </form>
      <Problem words={error} />
    </li>
  )
}

/** For everyone: the own money. For an admin: the limits, who asks for more, and who used how much. */
export default function ModelMoney({ money, onChanged }: { money: Money; onChanged: () => void }) {
  const [who, setWho] = useState('')
  const { mine, firm } = money
  const set = (scope: 'firm' | 'user' | 'job', person: string | null) => async (rupees: number | null) => { await api('models/money', { what: 'limit', scope, person, rupees }); onChanged() }
  const one = firm?.people.find((p) => p.id === who)
  const spent = firm?.people.filter((p) => p.used > 0 || p.own).sort((a, b) => b.used - a.used) ?? []
  return (
    <div className="flex flex-col gap-6">
      {firm && firm.asks.length > 0 && <ul aria-label="Who asks for more" className="flex flex-col gap-3">{firm.asks.map((a) => <Ask key={a.id} a={a} onDone={onChanged} />)}</ul>}
      {!firm && !mine.open && <p className={own.note}>Your firm has not allowed any money for outside models yet. The models in our own office cost nothing.</p>}
      {firm && <Used p={firm.firm} label="The firm this month" none="No limit is set, so no outside model is asked." />}
      <Used p={mine.mine} label="You this month" none="You have no limit of your own." />
      {!firm && mine.eachJob !== null && <p className={own.fine}>One job may use up to {rs(mine.eachJob)}.</p>}
      <p className={own.fine}>A new month begins on {day(mine.renews)}. The models in our own office cost nothing extra.</p>
      {firm && (
        <>
          <section aria-label="Limits" className="flex flex-col gap-4">
            <h3 className="font-medium">Limits</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <Limit key={`f${firm.firm.limit}`} label="The firm, each month" value={firm.firm.limit} empty="Without it no outside model is asked." onSave={set('firm', null)} />
              <Limit key={`u${firm.eachPerson}`} label="Each person, each month" value={firm.eachPerson} empty="Only the firm’s limit holds." onSave={set('user', null)} />
              <Limit key={`j${firm.eachJob}`} label="Each job" value={firm.eachJob} empty="Only the other limits hold." onSave={set('job', null)} />
            </div>
            <p className={own.fine}>At 80% people get a note. At the limit a job stands still and asks; nothing is lost.</p>
          </section>
          <section aria-label="People" className="flex flex-col gap-3">
            <h3 className="font-medium">People</h3>
            {spent.length === 0 ? <p className={own.fine}>Nobody has used money for outside models this month.</p> : (
              <ul className={own.list}>{spent.map((p) => <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-1 py-2.5"><span>{p.name}</span><span className="text-sm text-[color:var(--soft)]">{rs(p.used)}{p.limit !== null && ` of ${rs(p.limit)}`}{p.own && ', own limit'}</span></li>)}</ul>
            )}
            <label className={css.label}>Another limit for one person<select className={css.field} value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose</option>{firm.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {one && <Limit key={`${one.id}${one.own}${one.limit}`} label={`${one.name}, each month`} value={one.own ? one.limit : null} empty="The same as everybody." onSave={set('user', one.id)} />}
          </section>
        </>
      )}
    </div>
  )
}
