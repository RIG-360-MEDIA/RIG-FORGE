'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { LookView } from '@/lib/coworkers/model-admin'

import { api, type Sent } from './api'
import css from './coworkers.module.css'
import { Problem, useDo } from './modelBits'
import ModelForm, { detailsOf, EMPTY, type Page, type Typed } from './ModelForm'
import own from './models.module.css'

type Look = Sent<LookView>
type Offer = Look['offers'][number]
const SHOWN = 60

const size = (n: number | null): string => (n === null ? '' : `reads ${n >= 1_000_000 ? `${Math.round(n / 100_000) / 10} million` : `${Math.round(n / 1000)},000`}`)
/** Only the size is taken over. A price in dollars is shown, the admin enters it in rupees: that is what they pay. */
const from = (o: Offer, t: Typed): Typed => ({ ...t, name: o.name.replace(/^[\w. -]+: /, '').slice(0, 60), reads: o.reads === null ? '' : String(o.reads), writes: o.writes === null ? '' : String(o.writes), rupeesIn: '', rupeesOut: '', free: false })

/** A model from outside: the service, the key, the model, then price and rules. It is on only after its check went well. */
export default function ModelAdd({ page, onDone, onClose }: { page: Page; onDone: () => void; onClose: () => void }) {
  const [service, setService] = useState('')
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  const [look, setLook] = useState<Look | null>(null)
  const [find, setFind] = useState('')
  const [remote, setRemote] = useState('')
  const [typed, setTyped] = useState<Typed>(EMPTY)
  const { busy, error, clear, go } = useDo()
  const s = page.services.find((x) => x.id === service)
  const waits = look !== null && (look.state === 'waits' || look.state === 'looking')
  const lookId = look?.id
  useEffect(() => {
    if (!waits || !lookId) return
    const t = setInterval(() => { api<Look>(`models/firm?look=${encodeURIComponent(lookId)}`).then(setLook, () => {}) }, 1000)
    return () => clearInterval(t)
  }, [waits, lookId])

  const again = () => { setLook(null); setRemote(''); setFind(''); setTyped(EMPTY); clear() }
  const ask = () => void go(async () => {
    const r = await api<{ id: string }>('models/firm', { what: 'look', service, address: s?.address ? null : address, key })
    // The key has done its work here. It is never shown again.
    setKey('')
    setLook({ id: r.id, service, state: 'waits', words: null, canType: false, offers: [] })
  })
  const add = () => void go(async () => { await api('models/firm', { what: 'add', lookId, remote, details: detailsOf(typed) }); onDone() })
  const offers = (look?.offers ?? []).filter((o) => `${o.id} ${o.name}`.toLowerCase().includes(find.trim().toLowerCase()))
  const chosen = look?.offers.find((o) => o.id === remote)

  return (
    <section aria-label="Add a model" className={cn(css.card, css.wide, own.page, 'mt-4 flex flex-col gap-5')}>
      <div className="flex items-center gap-3"><h3 className="flex-1 text-lg font-medium">Add a model</h3><button type="button" className={css.pill} onClick={onClose}>Close</button></div>
      <div role="group" aria-label="Service" className={own.pick}>{page.services.map((x) => <button key={x.id} type="button" className={css.pill} aria-pressed={x.id === service} disabled={busy || waits} onClick={() => { setService(x.id); setAddress(''); again() }}>{x.name}</button>)}</div>
      {s && !look && (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); ask() }}>
          {!s.address && <label className={css.label}>Address<input className={css.field} type="url" autoComplete="off" placeholder={s.hint} value={address} onChange={(e) => setAddress(e.target.value)} /></label>}
          <label className={css.label}>Key<input className={css.field} type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} /></label>
          <p className={own.fine}>You make a key in your account at {s.name === 'Another service' ? 'the service' : s.name}. Forge locks it away and never shows it again.</p>
          <span><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || key.trim() === '' || (!s.address && address.trim() === '')}>See its models</button></span>
        </form>
      )}
      {waits && <p role="status" className="text-sm text-[color:var(--soft)]">Asking the service which models it has</p>}
      {look?.state === 'failed' && <div role="alert" className={own.note}><span>{look.words}</span>{!look.canType && <button type="button" className={cn(css.pill, 'self-start')} onClick={again}>Try again</button>}</div>}
      {look && !waits && look.canType && (
        <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); add() }}>
          <div className="flex flex-col gap-2">
            <label className={css.label}>{look.offers.length > 0 ? 'Find a model' : 'Name of the model, as the service writes it'}<input className={css.field} autoComplete="off" value={look.offers.length > 0 ? find : remote} onChange={(e) => { if (look.offers.length > 0) setFind(e.target.value); else setRemote(e.target.value) }} /></label>
            {look.offers.length > 0 && (
              <div className={own.offers} role="group" aria-label="Models of this service">
                {offers.slice(0, SHOWN).map((o) => <button key={o.id} type="button" className={own.offer} aria-pressed={o.id === remote} onClick={() => { setRemote(o.id); setTyped(from(o, typed)) }}><span>{o.name}</span><span>{size(o.reads)}</span></button>)}
                {offers.length === 0 && <p className="px-3 py-2 text-sm text-[color:var(--soft)]">Nothing with these letters.</p>}
                {offers.length > SHOWN && <p className="px-3 py-2 text-[13px] text-[color:var(--soft)]">And {offers.length - SHOWN} more. Type a part of the name.</p>}
              </div>
            )}
          </div>
          {chosen?.dollars && <p className={own.fine}>The service says ${chosen.dollars.in} for a million read and ${chosen.dollars.out} for a million written. Enter it in rupees, with tax.</p>}
          {remote.trim() !== '' && (
            <>
              <ModelForm value={typed} page={page} about={s?.about ?? null} onChange={(t) => { setTyped(t); clear() }} />
              <Problem words={error} />
              <span className="flex flex-wrap items-center gap-3"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Add and check it</button><span className={own.fine}>The check asks it four small things. That costs a few paise.</span></span>
            </>
          )}
        </form>
      )}
      {remote.trim() === '' && <Problem words={error} />}
    </section>
  )
}
