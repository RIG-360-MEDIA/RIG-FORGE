'use client'

import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { CompareCount } from '@/lib/coworkers/compare'
import type { ChoiceView } from '@/lib/coworkers/model-choice'
import type { SideView } from '@/lib/coworkers/side-models'

import { api, type Sent } from './api'
import css from './coworkers.module.css'
import ModelAdd from './ModelAdd'
import { day, Problem, rs, useDo } from './modelBits'
import ModelForm, { detailsOf, typedOf, type Known, type Page } from './ModelForm'
import ModelMoney, { Limit, type Money } from './ModelMoney'
import own from './models.module.css'

export type ModelTab = 'models' | 'usual' | 'money' | 'side' | 'compared'
const TONE: Partial<Record<Known['state'], 'good' | 'bad'>> = { on: 'good', failed: 'bad', stopped: 'bad' }
const STATE: Readonly<Record<Known['state'], string>> = { on: 'On', stopped: 'Stopped', checking: 'Being checked', 'not-checked': 'Not checked', failed: 'Check failed', off: 'Off' }
const MARK: Readonly<Record<string, string>> = { chat: 'talking', tools: 'tools', browser: 'browser', desktop: 'programs', hindi: 'Hindi', pictures: 'pictures', fast: 'fast answers' }
const priceOf = (m: Known): string => (m.rupeesIn + m.rupeesOut === 0 ? (m.inside ? 'Costs nothing extra' : 'Costs nothing') : `${rs(m.rupeesIn)} read, ${rs(m.rupeesOut)} written, for a million words`)

function forWhom(m: Known, page: Page): string {
  if (m.roles.length + m.people.length === 0) return 'Everybody'
  return [...m.roles.map((r) => `everybody with the role ${r.toLowerCase().replace(/_/g, ' ')}`), ...m.people.map((id) => page.people.find((p) => p.id === id)?.name ?? 'Someone who left')].join(', ')
}

function One({ m, page, onChanged }: { m: Known; page: Page; onChanged: () => void }) {
  const [part, setPart] = useState<'none' | 'change' | 'key' | 'away'>('none')
  const [typed, setTyped] = useState(() => typedOf(m))
  const [key, setKey] = useState('')
  const { busy, error, clear, go } = useDo()
  const show = (p: typeof part) => { clear(); setTyped(typedOf(m)); setKey(''); setPart(part === p ? 'none' : p) }
  const send = (body: unknown, at = 'models/firm') => void go(async () => { await api(at, body); setPart('none'); setKey(''); onChanged() })
  const service = page.services.find((s) => s.id === m.service)
  const [passed, failed] = [m.exams.filter((e) => e.passed), m.exams.filter((e) => !e.passed)]
  return (
    <div className={own.more}>
      {m.state !== 'on' && <p>{m.words}</p>}
      <dl className={own.facts}>
        {service && <><dt>Service</dt><dd>{service.name}, {m.remote}</dd></>}
        <dt>Price</dt><dd>{priceOf(m)}</dd>
        <dt>Reads</dt><dd>{m.reads.toLocaleString('en-IN')} words at once</dd>
        <dt>May read</dt><dd>{m.inside ? 'Everything a job holds' : m.work ? 'Work content, never private content' : 'Only public content'}</dd>
        <dt>For</dt><dd>{forWhom(m, page)}</dd>
        {m.marks.length > 0 && <><dt>Tested for</dt><dd>{m.marks.map((x) => MARK[x] ?? x).join(', ')}</dd></>}
        {passed.map((e) => <span key={e.mark + String(e.at)} className="contents"><dt>Exam passed</dt><dd>{e.exam}, {day(e.at)}</dd></span>)}
        {failed.map((e) => <span key={e.mark + String(e.at)} className="contents"><dt>Exam failed</dt><dd>{e.exam}, {day(e.at)}</dd></span>)}
        {m.keySetAt && <><dt>Key</dt><dd>Locked away since {day(m.keySetAt)}</dd></>}
        {m.spareId && <><dt>Spare</dt><dd>{page.models.find((x) => x.id === m.spareId)?.name ?? 'A model that is gone'}</dd></>}
        {m.checkedAt && <><dt>Checked</dt><dd>{day(m.checkedAt)}</dd></>}
      </dl>
      <span className={own.pick}>
        <button type="button" className={css.pill} disabled={busy || m.state === 'checking'} onClick={() => send({ id: m.id }, 'models/check')}>Check this model</button>
        <button type="button" className={css.pill} aria-pressed={part === 'change'} onClick={() => show('change')}>Change</button>
        {m.byFirm && <button type="button" className={css.pill} aria-pressed={part === 'key'} onClick={() => show('key')}>New key</button>}
        {(m.state === 'on' || m.state === 'stopped') && <button type="button" className={css.pill} disabled={busy} onClick={() => send({ what: 'turn', id: m.id, on: m.state === 'stopped' })}>{m.state === 'stopped' ? 'Start again' : 'Stop'}</button>}
        {m.byFirm && <button type="button" className={css.pill} aria-pressed={part === 'away'} onClick={() => show('away')}>Take away</button>}
      </span>
      {part === 'change' && (
        <form aria-label={`Change ${m.name}`} className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); send({ what: 'change', id: m.id, details: detailsOf(typed) }) }}>
          <ModelForm value={typed} page={page} about={service?.about ?? null} own={!m.byFirm} not={m.id} onChange={setTyped} />
          <span><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button></span>
        </form>
      )}
      {part === 'key' && (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); send({ what: 'key', id: m.id, key }) }}>
          <label className={css.label}>New key<input className={css.field} type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} /></label>
          <span><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || key.trim() === ''}>Save and check</button></span>
        </form>
      )}
      {part === 'away' && (
        <div className={own.note}><span>Take {m.name} away? Its key is deleted. Jobs that work with it stand still until their person chooses another model.</span>
          <span className="flex gap-2"><button type="button" className={cn(css.pill, css.danger)} disabled={busy} onClick={() => send({ what: 'remove', id: m.id })}>Take it away</button><button type="button" className={css.pill} onClick={() => setPart('none')}>Keep it</button></span>
        </div>
      )}
      <Problem words={error} />
    </div>
  )
}

function Listed({ page, money, onChanged }: { page: Page; money: Money | null; onChanged: () => void }) {
  const [open, setOpen] = useState('')
  const [adding, setAdding] = useState(false)
  return (
    <>
      {page.models.length === 0 && !adding && <p className="text-[color:var(--soft)]">There is no model yet.</p>}
      <ul className={own.list}>
        {page.models.map((m) => (
          <li key={m.id}>
            <button type="button" className={own.line} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? '' : m.id)}>
              <span className="min-w-0 flex-1"><span className={own.name}>{m.name}</span><span className={own.fine}>{m.inside ? 'In our office' : 'Outside company'} · {priceOf(m)}</span></span>
              <span className={own.tag} data-tone={TONE[m.state]}>{STATE[m.state]}</span><ChevronRight size={16} aria-hidden="true" />
            </button>
            {open === m.id && <One m={m} page={page} onChanged={onChanged} />}
          </li>
        ))}
      </ul>
      {!adding && <button type="button" className={cn(css.pill, css.solid, 'mt-4')} onClick={() => setAdding(true)}>Add a model</button>}
      {adding && money?.firm && money.firm.firm.limit === null && (
        <div className={cn(own.note, 'mt-4')}><span>First allow some money. Without a limit for the firm no outside model is asked, not even for its check.</span>
          <Limit label="The firm, each month" value={null} empty="" onSave={async (rupees) => { await api('models/money', { what: 'limit', scope: 'firm', person: null, rupees }); onChanged() }} />
        </div>
      )}
      {adding && <ModelAdd page={page} onDone={() => { setAdding(false); onChanged() }} onClose={() => setAdding(false)} />}
    </>
  )
}

/** The usual model of the person, and for an admin the one of the firm. For one coworker it counts before the one for all. */
function Usual({ coworkers, isAdmin }: { coworkers: Array<{ id: string; name: string }>; isAdmin: boolean }) {
  const [data, setData] = useState<{ choices: ChoiceView[]; models: Array<{ id: string; name: string }> } | null>(null)
  const [more, setMore] = useState('')
  const { busy, error, go } = useDo()
  const load = useCallback(() => api<{ choices: ChoiceView[]; models: Array<{ id: string; name: string }> }>('models/usual').then(setData, () => {}), [])
  useEffect(() => { void load() }, [load])
  if (!data) return <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  const { choices: list, models } = data
  const one = (label: string, coworkerId: string | null, forAll: boolean, none: string) => {
    const has = list.find((c) => c.coworkerId === coworkerId && c.forAll === forAll)
    return (
      <label key={`${coworkerId}${forAll}`} className={css.label}>{label}
        <select className={css.field} disabled={busy} value={has?.modelId ?? ''} onChange={(e) => void go(async () => { await api('models/usual', { coworkerId, forAll, modelId: e.target.value || null }); await load() })}>
          <option value="">{none}</option><option value="auto">Let Forge choose each time</option>
          {has && has.modelId !== 'auto' && !models.some((m) => m.id === has.modelId) && <option value={has.modelId}>{has.name}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
    )
  }
  const nameOf = (id: string): string => coworkers.find((c) => c.id === id)?.name ?? 'A coworker that is gone'
  const [mine, firms] = [list.filter((c) => !c.forAll && c.coworkerId), list.filter((c) => c.forAll && c.coworkerId)]
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-[color:var(--soft)]">What you choose for one job always comes first. Then the usual model of that coworker, then your own, then the firm’s.</p>
      {one('Your usual model', null, false, 'The same as the firm')}
      {mine.map((c) => one(`Yours for ${nameOf(c.coworkerId!)}`, c.coworkerId, false, 'No own one'))}
      {isAdmin && one('Usual model of the firm', null, true, 'Let Forge choose each time')}
      {isAdmin && firms.map((c) => one(`The firm’s for ${nameOf(c.coworkerId!)}`, c.coworkerId, true, 'No own one'))}
      <label className={css.label}>One coworker needs another<select className={css.field} value={more} onChange={(e) => setMore(e.target.value)}><option value="">Choose a coworker</option>{coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {more && !mine.some((c) => c.coworkerId === more) && one(`Yours for ${nameOf(more)}`, more, false, 'No own one')}
      {more && isAdmin && !more.startsWith('own-') && !firms.some((c) => c.coworkerId === more) && one(`The firm’s for ${nameOf(more)}`, more, true, 'No own one')}
      <Problem words={error} />
    </div>
  )
}

/** Four kinds of help beside the job's own model. */
function Sides() {
  const [sides, setSides] = useState<SideView[] | null>(null)
  const { busy, error, go } = useDo()
  const load = useCallback(() => api<{ sides: SideView[] }>('models/side').then((r) => setSides(r.sides), () => {}), [])
  useEffect(() => { void load() }, [load])
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-[color:var(--soft)]">These help beside the model that does the job. Without a choice here, our own machines do it.</p>
      {sides?.map((s) => (
        <label key={s.side} className={css.label}><span className="text-[15px] font-medium text-[color:var(--ink)]">{s.name}</span>{s.does}. {s.ready ? `Now: ${s.now}.` : 'Forge does not do this yet. Your choice counts once it does.'}
          <select className={css.field} disabled={busy} value={s.chosen ?? ''} onChange={(e) => void go(async () => { await api('models/side', { side: s.side, modelId: e.target.value || null }); await load() })}>
            <option value="">Our own machines</option>{s.options.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.inside ? 'in our office' : 'outside company'})</option>)}{s.canBeOff && <option value="off">Switched off</option>}
          </select>
          <span>{s.note}</span>
        </label>
      ))}
      <Problem words={error} />
    </div>
  )
}

function Compared() {
  const [counts, setCounts] = useState<CompareCount[] | null>(null)
  useEffect(() => { api<{ counts: CompareCount[] | null }>('models/compare').then((r) => setCounts(r.counts ?? []), () => {}) }, [])
  if (counts?.length === 0) return <p className="text-[color:var(--soft)]">Nobody has compared two models yet.</p>
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">How often people found one answer better than the other. What they asked stays with them.</p>
      <ul className={cn(own.list, 'mt-2')}>{counts?.map((c) => <li key={`${c.a.id} ${c.b.id}`} className="px-1 py-3"><span className="font-medium">{c.a.name} {c.a.won}, {c.b.name} {c.b.won}</span>{c.same > 0 && <span className="text-sm text-[color:var(--soft)]"> · {c.same} the same</span>}</li>)}</ul>
    </>
  )
}

const TABS: Array<[ModelTab, string, boolean]> = [['models', 'Models', true], ['usual', 'Usual model', false], ['money', 'Money', false], ['side', 'Side help', true], ['compared', 'Compared', true]]

/** Everything about AI models in one place: an admin sets them up, everyone sees the own usual model and money. */
export default function Models({ coworkers, start }: { coworkers: Array<{ id: string; name: string }>; start?: ModelTab }) {
  const [page, setPage] = useState<Page | null>(null)
  const [money, setMoney] = useState<Money | null>(null)
  const [tab, setTab] = useState<ModelTab | null>(start ?? null)
  const [error, setError] = useState(false)
  const load = useCallback(async () => {
    try {
      const m = await api<Money>('models/money')
      setMoney(m)
      if (m.firm) setPage(await api<Page>('models/firm'))
      setError(false)
    } catch { setError(true) }
  }, [])
  useEffect(() => { void load() }, [load])
  const checking = page?.models.some((m) => m.state === 'checking') ?? false
  useEffect(() => { if (!checking) return; const t = setInterval(() => void load(), 2000); return () => clearInterval(t) }, [checking, load])
  if (!money) return error ? <p role="alert">This cannot be opened right now. Try again in a moment.</p> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>
  const isAdmin = money.firm !== null
  const tabs = TABS.filter(([, , admin]) => isAdmin || !admin)
  const now = tabs.some(([t]) => t === tab) ? tab! : tabs[0]![0]
  return (
    <section aria-label="AI models" className={own.page}>
      <div role="group" aria-label="Which part" className={own.pick}>{tabs.map(([id, name]) => <button key={id} type="button" className={css.pill} aria-pressed={now === id} onClick={() => setTab(id)}>{name}{id === 'money' && (money.firm?.asks.length ?? 0) > 0 && ` · ${money.firm!.asks.length}`}</button>)}</div>
      <div className="mt-5">
        {now === 'models' && (page ? <Listed page={page} money={money} onChanged={() => void load()} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>)}
        {now === 'usual' && <Usual coworkers={coworkers} isAdmin={isAdmin} />}
        {now === 'money' && <ModelMoney money={money} onChanged={() => void load()} />}
        {now === 'side' && <Sides />}
        {now === 'compared' && <Compared />}
      </div>
    </section>
  )
}
