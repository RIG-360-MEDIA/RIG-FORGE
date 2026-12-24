import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { SignInView } from '@/lib/coworkers/sign-in'

import { api, type AddedTool, type Sent } from './api'
import { Plain, Small, SOFT, when } from './bits'
import css from './coworkers.module.css'

type Action = AddedTool['actions'][number]
export interface Trial { action: string; details: Record<string, unknown> }
/** The details an action asks for, as the simple fields of its form. */
export const fieldsOf = (a: Action | undefined): string[] => Object.keys((a?.schema.properties as Record<string, unknown> | undefined) ?? {}).slice(0, 12)
const must = (a: Action | undefined, field: string): boolean => Array.isArray(a?.schema.required) && (a.schema.required as unknown[]).includes(field)
/** What was typed, in the kind the form asks for. Empty fields are left out. */
export function detailsOf(a: Action, typed: Readonly<Record<string, string>>): Record<string, unknown> {
  const kinds = (a.schema.properties ?? {}) as Record<string, { type?: unknown }>
  return Object.fromEntries(fieldsOf(a).filter((f) => (typed[f] ?? '').trim() !== '').map((f) => {
    const [kind, text] = [kinds[f]?.type, typed[f]!.trim()]
    if ((kind === 'number' || kind === 'integer') && Number.isFinite(Number(text))) return [f, Number(text)]
    if (kind === 'boolean' && /^(?:yes|no|true|false)$/i.test(text)) return [f, /^(?:yes|true)$/i.test(text)]
    return [f, text]
  }))
}

/** One look, chosen by the admin, that shows whether the connection works. */
export function TrialForm({ actions, busy, onTry, onCancel }: { actions: readonly Action[]; busy: boolean; onTry: (t: Trial) => void; onCancel: () => void }) {
  const [name, setName] = useState(actions[0]?.name ?? '')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const a = actions.find((x) => x.name === name)
  return (
    <form aria-label="Test it with" className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (a) onTry({ action: a.name, details: detailsOf(a, typed) }) }}>
      <label className={css.label}>Test it with<select className={css.field} value={name} onChange={(e) => { setName(e.target.value); setTyped({}) }}>{actions.map((x) => <option key={x.name}>{x.name}</option>)}</select></label>
      {fieldsOf(a).map((f) => <label key={f} className={css.label}>{f}<input className={css.field} required={must(a, f)} value={typed[f] ?? ''} onChange={(e) => setTyped({ ...typed, [f]: e.target.value })} /></label>)}
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy || !a}>Test</button><button type="button" className={css.pill} onClick={onCancel}>Cancel</button></span>
    </form>
  )
}

/** Whether a tool works, from a real answer, never from a guess. */
export function ToolHealth({ tool: t, busy, change }: { tool: AddedTool; busy: boolean; change: (b: object) => void }) {
  const [mode, setMode] = useState<'' | 'test' | 'key'>('')
  const [key, setKey] = useState('')
  const h = t.health
  const looks = t.actions.filter((a) => a.risk === 'R')
  return (
    <div className="mt-1.5">
      <p className={cn('text-sm', h.state === 'failed' && 'text-[color:var(--bad)]')}>{h.words}{h.goodAt && <span className="text-[color:var(--soft)]"> {h.state === 'ready' ? 'Last' : 'It last worked'} {when(String(h.goodAt))}.</span>}</p>
      {(h.said || h.lines) && <details className={css.fold}><summary>{h.said ? 'What it said' : 'What came back'}</summary><p className="whitespace-pre-wrap break-words pt-1 text-sm text-[color:var(--soft)]"><Plain text={(h.said ?? h.lines)!} /></p></details>}
      {mode === 'test' && <TrialForm actions={looks} busy={busy} onCancel={() => setMode('')} onTry={(test) => { setMode(''); change({ what: 'try', test }) }} />}
      {mode === 'key' && <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); change({ what: 'key', secret: key }); setKey(''); setMode('') }}><label className={css.label}>New key<input autoFocus type="password" autoComplete="off" required maxLength={4000} className={css.field} value={key} onChange={(e) => setKey(e.target.value)} /></label><span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => { setKey(''); setMode('') }}>Cancel</button></span></form>}
      {mode === '' && <span className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
        {t.test && h.state !== 'trying' && <Small off={busy} label={`Test ${t.name}`} onClick={() => change({ what: 'try' })}>Test it now</Small>}
        {looks.length > 0 && h.state !== 'trying' && <Small off={busy} label={`Choose the test of ${t.name}`} onClick={() => setMode('test')}>{t.test ? 'Another test' : 'Test it…'}</Small>}
        <Small off={busy} label={`New key for ${t.name}`} onClick={() => setMode('key')}>New key</Small>
      </span>}
    </div>
  )
}

const mayOpen = (address: string): boolean => URL.canParse(address) && (new URL(address).protocol === 'https:' || ['localhost', '127.0.0.1'].includes(new URL(address).hostname))

/** Signing in at another service. The address is shown in full, and only the admin's own click opens it. */
export function ToolSignIn({ tool: t, view: s, busy, onDone }: { tool: AddedTool; view: Sent<SignInView> | undefined; busy: boolean; onDone: (fn: () => Promise<unknown>) => void }) {
  const [number, setNumber] = useState({ clientId: '', clientSecret: '' })
  if (t.kind !== 'mcp') return null
  const send = (body: object) => onDone(() => api('tools/sign-in', { id: t.id, ...body }))
  const begin = <button type="button" className={css.pill} disabled={busy} onClick={() => send({ what: 'begin' })}>{s?.state === 'failed' ? 'Sign in again' : 'Sign in'}</button>
  if (!s) return t.statusReason === 'sign-in-needed' ? <div className="mt-3 flex flex-col items-start gap-2 text-sm"><p>This service wants somebody to sign in. One sign-in counts for the whole company.</p>{begin}</div> : null
  return (
    <div className="mt-3 flex flex-col items-start gap-2 text-sm" aria-live="polite">
      <p className={cn(s.state === 'failed' && 'text-[color:var(--bad)]')}>{s.words}</p>
      {s.said && <p className={SOFT}>It said: <Plain text={s.said} /></p>}
      {s.address && s.host && (
        <>
          <p className="break-all rounded-2xl bg-[color:var(--bubble)] px-4 py-3 text-[color:var(--soft)]"><Address full={s.address} host={s.host} /></p>
          {s.strange && <p className="text-[color:var(--bad)]">This name has unusual letters in it. It may only look like the real place.</p>}
          {mayOpen(s.address) && <a className={cn(css.pill, css.solid)} href={s.address} target="_blank" rel="noopener noreferrer">Open and sign in<ExternalLink size={15} aria-hidden="true" /></a>}
          <p className={SOFT}>One sign-in counts for the whole company.</p>
        </>
      )}
      {s.needsNumber && (
        <form className="flex w-full flex-col gap-3" onSubmit={(e) => { e.preventDefault(); send({ what: 'number', clientId: number.clientId, clientSecret: number.clientSecret || null }); setNumber({ clientId: '', clientSecret: '' }) }}>
          <p>Register Forge at this service. Give it this address to come back to:<code className="mt-1 block select-all break-all">{s.returnAddress}</code></p>
          <label className={css.label}>The number it gives (client ID)<input required maxLength={2000} className={css.field} value={number.clientId} onChange={(e) => setNumber({ ...number, clientId: e.target.value })} /></label>
          <label className={css.label}>The secret, if it gives one<input type="password" autoComplete="off" maxLength={4000} className={css.field} value={number.clientSecret} onChange={(e) => setNumber({ ...number, clientSecret: e.target.value })} /></label>
          <button type="submit" className={cn(css.pill, css.solid, 'self-start')} disabled={busy}>Save</button>
        </form>
      )}
      {s.state === 'failed' && !s.needsNumber && begin}
      {(s.state === 'signed-in' || (s.state === 'ready' && s.mine)) && <Small off={busy} label={`Sign out of ${t.name}`} sure={s.state === 'signed-in' ? `Sign out of ${t.name}? Coworkers can no longer use it.` : undefined} onClick={() => send({ what: 'out' })}>{s.state === 'signed-in' ? 'Sign out' : 'Leave it'}</Small>}
    </div>
  )
}

/** The whole address, with the place it belongs to standing out. */
function Address({ full, host }: { full: string; host: string }) {
  const at = full.indexOf(host)
  if (at < 0) return <><b className="font-semibold text-[color:var(--ink)]">{host}</b> · {full}</>
  return <>{full.slice(0, at)}<b className="font-semibold text-[color:var(--ink)]">{host}</b>{full.slice(at + host.length)}</>
}
