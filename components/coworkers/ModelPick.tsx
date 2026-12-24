'use client'

import { Check, ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { Picker, PickModel } from '@/lib/coworkers/model-pick'

import { api, type Sent } from './api'
import css from './coworkers.module.css'
import { Problem, useDo } from './modelBits'
import own from './models.module.css'

type Model = Sent<PickModel>
type View = Sent<Picker>
/** '' is the usual one, 'auto' lets Forge choose. */
export type Picked = string
interface NewJob { coworkerId: string; goal: string; files: boolean; skillId?: string; value: Picked; onPick: (id: Picked) => void; /** True while the person has not yet said yes to a costly job. */ onHold?: (hold: boolean) => void; /** True while the cost stands there and the person has said yes to it. */ onAgreed?: (yes: boolean) => void; /** Goes up when the server asked for that yes: look again and show the cost. */ asked?: number }
interface Running { jobId: string; /** Something of the job changed. */ onChanged: () => void }

const good = (m: Model): string => {
  const can = [m.marks.tools && 'tools', m.marks.browser && 'browser', m.marks.desktop && 'programs', m.marks.hindi && 'Hindi'].filter(Boolean)
  return [can.length > 0 && `Tested for ${can.join(', ')}`, m.marks.pictures && 'Sees pictures'].filter(Boolean).join(' · ')
}

function Row({ m, chosen, onPick }: { m: Model; chosen: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={chosen} aria-disabled={m.no !== null} className={own.one} onClick={() => { if (!m.no) onPick() }}>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={own.name}>{m.name}</span>{!m.no && m.labels.map((l) => <span key={l} className={own.tag}>{l}</span>)}</span>
        {m.no ? <span className={own.fine}>{m.no.words}</span> : (
          <>
            <span className={own.fine}>{m.inside ? 'In our office' : 'Outside company'} · {m.price} · {m.reads}</span>
            {good(m) && <span className={own.fine}>{good(m)}</span>}
            {m.hours && <span className={own.fine}>{m.hours}</span>}
          </>
        )}
      </span>
      <span className={own.mark}>{chosen && <Check size={17} aria-hidden="true" />}</span>
    </button>
  )
}

/** Every model with what it is good for. What may not be used stays in sight, with the reason. */
function List({ view, value, usual, onPick, onClose, error }: { view: View; value: Picked; /** The first row, when there is a usual one to go back to. */ usual: boolean; onPick: (id: Picked) => void; onClose: () => void; error: string | null }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal() }, [])
  const [can, cannot] = [view.models.filter((m) => !m.no), view.models.filter((m) => m.no)]
  const plain = (id: Picked, name: string, words: string) => (
    <button type="button" role="radio" aria-checked={value === id} className={own.one} onClick={() => onPick(id)}>
      <span className="min-w-0 flex-1"><span className={own.name}>{name}</span><span className={own.fine}>{words}</span></span>
      <span className={own.mark}>{value === id && <Check size={17} aria-hidden="true" />}</span>
    </button>
  )
  return (
    <dialog ref={box} aria-label="Choose a model" className={cn(own.dialog, own.page)} onClose={onClose} onClick={(e) => { if (e.target === box.current) onClose() }}>
      <div className={own.inner}>
        <div className="flex items-start gap-3 px-6 pb-2 pt-5">
          <div className="min-w-0 flex-1"><h2 className="text-lg font-medium">Who should do it?</h2>{view.privateTalk && <p className="text-sm text-[color:var(--soft)]">This holds private content, so only a model in our own office may read it.</p>}</div>
          <button type="button" className={css.pill} onClick={onClose}>Close</button>
        </div>
        <div className={own.scroll} role="radiogroup" aria-label="Models">
          {error && <div className="px-3 pb-2"><Problem words={error} /></div>}
          {usual && view.now && plain('', `The usual one: ${view.now.name}`, view.now.words)}
          {view.auto && !(usual && view.now?.by === 'auto') ? plain('auto', `Let Forge choose: ${view.auto.name}`, view.auto.words) : null}
          {can.length > 0 && <p className={own.head}>Or choose yourself</p>}
          {can.map((m) => <Row key={m.id} m={m} chosen={m.id === value} onPick={() => onPick(m.id)} />)}
          {cannot.length > 0 && <p className={own.head}>Not for this job</p>}
          {cannot.map((m) => <Row key={m.id} m={m} chosen={m.id === value} onPick={() => {}} />)}
          {view.models.length === 0 && <p className="px-3 py-4 text-sm text-[color:var(--soft)]">There is no model yet. An admin adds one under Settings.</p>}
        </div>
      </div>
    </dialog>
  )
}

const Opener = ({ name, where, onOpen, busy }: { name: string; where: string; onOpen: () => void; busy?: boolean }) => (
  <button type="button" className={own.open} aria-haspopup="dialog" aria-label={`AI model: ${name}, ${where}`} disabled={busy} onClick={onOpen}>
    <span className="min-w-0 truncate">{name}</span><span className="hidden shrink-0 sm:inline">· {where}</span><ChevronDown size={14} aria-hidden="true" className="shrink-0" />
  </button>
)
const whereOf = (m: Model | undefined): string => (!m ? 'none chosen' : m.inside ? 'in our office' : 'outside company')

/** For a new job. What is typed decides which models may read it, so it is asked again when the words change. */
export default function ModelPick({ coworkerId, goal, files, skillId, value, onPick, onHold, onAgreed, asked = 0 }: NewJob) {
  const [view, setView] = useState<View | null>(null)
  const [open, setOpen] = useState(false)
  const [yes, setYes] = useState('')
  useEffect(() => {
    let over = false
    const t = setTimeout(() => { api<View>('models/pick', { coworkerId, goal: goal.slice(0, 8000), files, ...(skillId ? { skillId } : {}) }).then((v) => { if (!over) setView(v) }, () => {}) }, 350)
    return () => { over = true; clearTimeout(t) }
  }, [coworkerId, goal, files, skillId, asked])
  const id = value === '' ? view?.now?.modelId : value === 'auto' ? view?.auto?.modelId : value
  const m = view?.models.find((x) => x.id === id)
  // One that may not do this job is replaced by the usual one, and that one may cost more.
  const works = m?.no && !m.inside ? view?.models.find((x) => x.id === view.now?.modelId) : m
  const big = works?.estimate?.big && !works.no ? works.estimate : null
  const hold = big !== null && yes !== `${works!.id} ${big.words}`
  useEffect(() => { onHold?.(hold) }, [hold, onHold])
  const agreed = big !== null && !hold
  // A yes belongs to this one job, so it ends with this list.
  useEffect(() => { onAgreed?.(agreed); return () => onAgreed?.(false) }, [agreed, onAgreed])
  const cost = useRef<HTMLDivElement>(null)
  useEffect(() => { if (asked > 0 && hold) cost.current?.scrollIntoView({ block: 'nearest' }) }, [asked, hold])
  if (!view) return null
  const other = view.auto && view.auto.modelId !== id ? view.auto : null
  const swap = other && <button type="button" className={cn(css.pill, 'self-start')} onClick={() => onPick('auto')}>Take {other.name} instead</button>
  return (
    <>
      <Opener name={m?.name ?? 'Choose a model'} where={whereOf(m)} onOpen={() => setOpen(true)} />
      {open && <List view={view} value={value} usual error={null} onClose={() => setOpen(false)} onPick={(x) => { onPick(x); setOpen(false) }} />}
      {m?.no && <div role="status" className={cn(own.note, 'basis-full')}><span>{m.name} cannot do this job. {m.no.words}</span>{swap}</div>}
      {m && !m.no && m.offNow && <div role="status" className={cn(own.note, 'basis-full')}><span>{m.name}: {m.hours}. The job waits until then.</span>{swap}</div>}
      {big && (
        <div ref={cost} role="group" aria-label="What it costs" className={cn(own.note, 'basis-full')}>
          <span>{works !== m && `${works!.name} does it instead. `}{big.words}</span>
          <label className={own.tickBox}><input type="checkbox" checked={!hold} onChange={(e) => setYes(e.target.checked ? `${works!.id} ${big.words}` : '')} /><span>Yes, it may cost that much</span></label>
        </div>
      )}
    </>
  )
}

/** For a talk under way: the new one works from the next step on. Plan, files and open questions stay. */
export function ModelChange({ jobId, label, onChanged }: Running & { /** On the button, in place of the model's name. */ label?: string }) {
  const [view, setView] = useState<View | null>(null)
  const [open, setOpen] = useState(false)
  const [told, setTold] = useState<string | null>(null)
  const { busy, error, clear, go } = useDo()
  const load = useCallback(() => api<View>('models/pick', { jobId }).then(setView, () => {}), [jobId])
  useEffect(() => { setTold(null); void load() }, [load])
  if (!view?.now) return null
  // What was chosen last, also while the old one still finishes its step.
  const { modelId: id, name } = view.coming ?? view.now
  const pick = async (to: Picked) => {
    const ok = await go(async () => {
      const r = await api<{ name: string; from: 'now' | 'next-step' | 'same' }>('models/change', { jobId, modelId: to })
      setTold(r.from === 'same' ? `${r.name} does this job already.` : r.from === 'now' ? `${r.name} does this job now.` : `${r.name} goes on from the next step. If the talk is too long for it, it is made shorter first.`)
    })
    if (!ok) return
    setOpen(false)
    await load()
    onChanged()
  }
  const show = () => { clear(); void load(); setOpen(true) }
  return (
    <>
      {label ? <button type="button" className={css.pill} aria-haspopup="dialog" disabled={busy} onClick={show}>{label}</button> : <Opener name={name} where={whereOf(view.models.find((m) => m.id === id))} busy={busy} onOpen={show} />}
      {open && <List view={view} value={id} usual={false} error={error} onClose={() => setOpen(false)} onPick={(x) => void pick(x)} />}
      <span role="status" className="min-w-0 text-[13px] text-[color:var(--soft)]">{told ?? (view.coming ? `${view.coming.name} goes on from the next step.` : null)}</span>
    </>
  )
}

/** A job that stands still because of its model or its money: what the person can do now. */
export function StandsStill({ jobId, reason, onChanged }: Running & { reason: string }) {
  const [asking, setAsking] = useState(false)
  const [words, setWords] = useState('')
  const [asked, setAsked] = useState(false)
  const { busy, error, go } = useDo()
  if (reason !== 'needs-money' && reason !== 'needs-other-model') return null
  const send = () => void go(async () => { await api('models/money', { what: 'ask', jobId, words }); setAsked(true); setAsking(false); onChanged() })
  return (
    <section aria-label="This job stands still" className={cn(own.note, own.page)}>
      <span>{reason === 'needs-money' ? 'This job stands still: the money for outside models is used up. Nothing is lost.' : 'This job stands still: its model may not go on. Nothing was sent to it.'}</span>
      <span className="flex flex-wrap items-center gap-2"><ModelChange jobId={jobId} label="Choose another model" onChanged={onChanged} />
        {reason === 'needs-money' && !asked && !asking && <button type="button" className={css.pill} onClick={() => setAsking(true)}>Ask for more money</button>}
      </span>
      {asked && <span role="status">Your admin was asked. The job goes on by itself after a yes.</span>}
      {asking && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); send() }}>
          <label className={css.label}>What is it for? (optional)<input className={css.field} maxLength={500} value={words} onChange={(e) => setWords(e.target.value)} /></label>
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Ask</button><button type="button" className={css.pill} onClick={() => setAsking(false)}>Not now</button></span>
        </form>
      )}
      <Problem words={error} />
    </section>
  )
}
