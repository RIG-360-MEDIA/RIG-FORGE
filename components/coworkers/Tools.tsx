'use client'

import { useCallback, useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import { PLATFORMS } from '@/lib/coworkers/platforms'
import type { SignInView } from '@/lib/coworkers/sign-in'
import { saysItChanges } from '@/lib/coworkers/writes'

import { api, type AddedTool, type Sent } from './api'
import css from './coworkers.module.css'
import { Plain } from './Knows'
import ReadyTools, { type Ready } from './ReadyTools'
import { ToolHealth, ToolSignIn } from './ToolLink'

type Risk = AddedTool['actions'][number]['risk']
const RISK: Array<[Risk, string]> = [['R', 'Only looks'], ['C', 'Changes things (asks first)'], ['S', 'Sends or orders (asks with fingerprint)'], ['X', 'Deletes (asks with fingerprint)']]
const STATUS: Record<AddedTool['status'], string> = { checking: 'Looking at it…', review: 'Waiting for you to read it', on: 'On', off: 'Off', changed: 'Paused: it changed' }
const KINDS: Array<[AddedTool['kind'], string, string]> = [['mcp', 'Tool server (MCP)', 'It tells Forge what it can do. You read that and decide.'], ['service', 'Web service', 'You describe one thing it can do. Add more later.'], ['social', 'Social media account', 'A Facebook page or Instagram account of the company.']]
type Method = NonNullable<AddedTool['actions'][number]['method']>
interface Draft { kind: AddedTool['kind']; name: string; address: string; secret: string; secretHeader: string; platform: keyof typeof PLATFORMS; account: string; action: string; does: string; method: Method; path: string; needs: string; risk: Risk }
const says = (name: string, describe: string): boolean => saysItChanges({ name, describe })
const EMPTY: Draft = { kind: 'mcp', name: '', address: '', secret: '', secretHeader: 'authorization', platform: 'facebook', account: '', action: '', does: '', method: 'GET', path: '/', needs: '', risk: 'R' }

/** "id, city?" becomes a form: a question mark means it may be left out. */
const formOf = (needs: string): Record<string, unknown> => {
  const names = needs.split(',').map((x) => x.trim()).filter(Boolean)
  return { type: 'object', properties: Object.fromEntries(names.map((n) => [n.replace(/\?$/, ''), { type: 'string' }])), required: names.filter((n) => !n.endsWith('?')), additionalProperties: false }
}

const NOTES: Record<AddedTool['notes'][number]['what'], string> = { cleaned: 'Hidden letters were taken out of its words.', 'hidden-in-name': 'Left out: its name holds letters nobody can see.', 'hidden-in-detail': 'Left out: one of its details holds letters nobody can see.', 'name-not-usable': 'Left out: Forge cannot use its name.', 'form-not-usable': 'Left out: Forge cannot check what it asks for.' }

/** Tools the company adds itself. Only admins see this. */
export default function Tools({ said }: { said?: string }) {
  const [tools, setTools] = useState<AddedTool[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState<Ready[]>([])
  const [signIns, setSignIns] = useState<Record<string, Sent<SignInView>>>({})
  const [asked, setAsked] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [d, s] = await Promise.all([api<{ tools: AddedTool[]; ready: Ready[] }>('tools'), api<{ signIns: Record<string, Sent<SignInView>> }>('tools/sign-in')])
    setTools(d.tools)
    setReady(d.ready)
    setSignIns(s.signIns)
  }, [])
  const looking = (tools?.some((t) => t.status === 'checking' || t.health.state === 'trying') ?? false) || Object.values(signIns).some((s) => ['getting-ready', 'ready', 'finishing'].includes(s.state))
  useEffect(() => { load().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.')) }, [load])
  useEffect(() => {
    if (!looking) return
    const timer = setInterval(() => { void load().catch(() => {}) }, 3000)
    return () => clearInterval(timer)
  }, [looking, load])
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    setAsked(null)
    let ok = true
    await fn().catch((e: unknown) => { ok = false; setError(e instanceof Error ? e.message : 'Something went wrong.') })
    await load().catch(() => {})
    setBusy(false)
    return ok
  }
  const tryAll = () => void act(async () => { const r = await api<{ asked: number; without: string[] }>('tools/change', { what: 'try-all' }); setAsked(`${r.asked === 1 ? 'One tool is' : `${r.asked} tools are`} being tested.${r.without.length > 0 ? ` No test chosen yet: ${r.without.join(', ')}.` : ''}`) })
  const add = (d: Draft) => act(async () => {
    const base = { kind: d.kind, name: d.name }
    if (d.kind === 'social') await api('tools', { ...base, secret: d.secret, platform: d.platform, account: d.account })
    else await api('tools', { ...base, address: d.address, secret: d.secret || null, secretHeader: d.secretHeader, ...(d.kind === 'service' ? { actions: [{ name: d.action.trim().replace(/\s+/g, '_'), describe: d.does, schema: formOf(d.needs), risk: d.risk === 'R' && says(d.action, d.does) ? 'S' : d.risk, on: true, method: d.method, path: d.path }] } : {}) })
    setDraft(null)
  })
  const input = (label: string, key: 'name' | 'address' | 'account' | 'action' | 'does' | 'path' | 'needs' | 'secretHeader', hint: string, more: { required?: boolean } = { required: true }) => draft && (
    <label className={css.label}>{label}<input className={css.field} value={draft[key]} placeholder={hint} maxLength={500} {...more} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} /></label>
  )
  return (
    <div>
      <p className="text-sm text-[color:var(--soft)]">Add a tool and every coworker allowed to use added tools can find it straight away. Its key stays locked in Forge.</p>
      {said && <p role="status" className="mt-3 text-sm">{said === 'yes' ? 'Signed in. Forge now looks at what this service can do.' : 'The sign-in did not work. Its tool below says why.'}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {asked && <p role="status" className="mt-3 text-sm text-[color:var(--soft)]"><Plain text={asked} /></p>}
      {!draft && <span className="mt-5 flex flex-wrap gap-2"><button type="button" className={cn(css.pill, css.solid)} onClick={() => setDraft(EMPTY)}>Add a tool</button>{(tools?.length ?? 0) > 1 && <button type="button" className={css.pill} disabled={busy} onClick={tryAll}>Test all of them</button>}</span>}
      {draft && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void add(draft) }}>
          <label className={css.label}>Kind<select className={css.field} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Draft['kind'] })}>{KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <p className="text-[13px] text-[color:var(--soft)]">{KINDS.find(([k]) => k === draft.kind)![2]}</p>
          {input('Name', 'name', 'Material prices')}
          {draft.kind === 'social' ? (
            <>
              <label className={css.label}>Where<select className={css.field} value={draft.platform} onChange={(e) => setDraft({ ...draft, platform: e.target.value as Draft['platform'] })}>{Object.entries(PLATFORMS).map(([k, p]) => <option key={k} value={k}>{p.name}{p.publish ? '' : ' (drafts and answers only)'}</option>)}</select></label>
              {input('Account number', 'account', 'Numbers only, from the page’s settings')}
            </>
          ) : input('Address', 'address', 'https://')}
          {draft.kind === 'service' && (
            <>
              {input('What to call this action', 'action', 'find price')}
              {input('What it does', 'does', 'Gives today’s price of a material')}
              <span className="flex gap-3">
                <label className={css.label}>Way<select className={css.field} value={draft.method} onChange={(e) => { const method = e.target.value as Method; setDraft({ ...draft, method, risk: method === 'GET' ? draft.risk : draft.risk === 'R' ? 'S' : draft.risk }) }}>{(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((x) => <option key={x}>{x}</option>)}</select></label>
                <span className="flex-1">{input('Path', 'path', '/materials/{name}')}</span>
              </span>
              {input('What it needs', 'needs', 'name, city?  (? means it may be left out)', {})}
              <RiskPick label="How careful" value={draft.risk === 'R' && says(draft.action, draft.does) ? 'S' : draft.risk} writes={draft.method !== 'GET' || says(draft.action, draft.does)} onPick={(risk) => setDraft({ ...draft, risk })} />
            </>
          )}
          <label className={css.label}>Key{draft.kind === 'social' ? '' : ' (if it needs one)'}<input type="password" autoComplete="off" required={draft.kind === 'social'} className={css.field} value={draft.secret} onChange={(e) => setDraft({ ...draft, secret: e.target.value })} /></label>
          {draft.kind !== 'social' && draft.secret && input('Header the key goes in', 'secretHeader', 'authorization')}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Add</button><button type="button" className={css.pill} onClick={() => setDraft(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-4 flex flex-col">
        {tools?.map((t) => <Tool key={`${t.id}-${t.fingerprint}`} tool={t} busy={busy} change={(b) => void act(() => api('tools/change', { id: t.id, ...b }))} act={act} signIn={signIns[t.id]} />)}
      </ul>
      {tools?.length === 0 && !draft && <p className="mt-6 text-[color:var(--soft)]">No tools added yet.</p>}
      {!draft && <ReadyTools ready={ready} busy={busy} onAdd={(id, secret) => act(() => api('tools', { kind: 'ready', ready: id, secret }))} />}
    </div>
  )
}

function RiskPick({ label, value, writes, onPick }: { label: string; value: Risk; writes?: boolean; onPick: (r: Risk) => void }) {
  return <label className={css.label}>{label}<select className={css.field} value={value} onChange={(e) => onPick(e.target.value as Risk)}>{RISK.filter(([r]) => !(writes && r === 'R')).map(([r, n]) => <option key={r} value={r}>{n}</option>)}</select></label>
}

function Tool({ tool: t, busy, change, act, signIn }: { tool: AddedTool; busy: boolean; change: (b: object) => void; act: (fn: () => Promise<unknown>) => Promise<boolean>; signIn: Sent<SignInView> | undefined }) {
  const was = (name: string) => t.actions.find((a) => a.name === name)
  const [picks, setPicks] = useState(() => Object.fromEntries((t.seen ?? []).map((a) => [a.name, { risk: was(a.name)?.risk === 'R' && saysItChanges(a) ? ('S' as Risk) : was(a.name)?.risk ?? ('S' as Risk), on: was(a.name)?.on ?? false }])))
  const words = (name: string): string | null => { const a = was(name); return a && t.status === 'changed' && a.describe !== t.seen?.find((s) => s.name === name)?.describe ? a.describe : null }
  return (
    <li className="border-b border-[color:var(--line)] py-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold"><Plain text={t.name} /></h3>
          <p className="break-words text-sm text-[color:var(--soft)]">{STATUS[t.status]} · {new URL(t.address).host}</p>
        </div>
        {(t.status === 'on' || t.status === 'off') && <input type="checkbox" role="switch" aria-label={`${t.name} on`} className={css.switch} checked={t.status === 'on'} disabled={busy} onChange={(e) => change({ what: e.target.checked ? 'on' : 'off' })} />}
      </div>
      {t.notes.length > 0 && <ul aria-label="What Forge noticed" className="mt-1 text-[13px] text-[color:var(--soft)]">{t.notes.map((n, i) => <li key={i} className="break-words"><Plain text={n.action} />: {NOTES[n.what]}</li>)}</ul>}
      {!t.seen && t.status !== 'checking' && t.actions.length > 0 && <ToolHealth tool={t} busy={busy} change={change} />}
      <ToolSignIn tool={t} view={signIn} busy={busy} onDone={(fn) => void act(fn)} />
      {t.status === 'review' && !t.seen && t.statusReason !== 'sign-in-needed' && <p className="mt-2 text-sm">{t.statusReason === 'key-refused' ? 'It did not accept the key.' : t.statusReason === 'nothing-to-use' ? 'It has nothing Forge can use safely.' : 'It did not answer. Check the address.'}</p>}
      {t.seen && (
        <div className={cn(css.card, css.wide, 'mt-3 flex flex-col gap-4')}>
          <p className="text-[13px] text-[color:var(--soft)]">These are its own words. Turn on only what you need, and say how careful to be.</p>
          {t.seen.map((a) => (
            <div key={a.name} className="flex flex-col gap-2">
              <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" role="switch" className={css.switch} checked={picks[a.name]?.on ?? false} onChange={(e) => setPicks({ ...picks, [a.name]: { ...picks[a.name]!, on: e.target.checked } })} />{a.name}</label>
              <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--soft)]"><Plain text={a.describe} /></p>
              {words(a.name) && <p className="whitespace-pre-wrap break-words text-sm">Before it said: <Plain text={words(a.name)!} /></p>}
              {picks[a.name]?.on && <RiskPick label={`How careful with ${a.name}`} value={picks[a.name]!.risk} writes={saysItChanges(a)} onPick={(risk) => setPicks({ ...picks, [a.name]: { ...picks[a.name]!, risk } })} />}
            </div>
          ))}
          <button type="button" className={cn(css.pill, css.solid, 'self-start')} disabled={busy || !Object.values(picks).some((p) => p.on)} onClick={() => change({ what: 'accept', fingerprint: t.fingerprint, choices: Object.entries(picks).map(([name, p]) => ({ name, ...p })) })}>Accept and turn on</button>
        </div>
      )}
      {!t.seen && t.actions.length > 0 && <details className={css.fold}><summary>What it can do</summary><ul className="pt-1 text-sm text-[color:var(--soft)]">{t.actions.filter((a) => a.on).map((a) => <li key={a.name} className="py-1"><b className="font-medium">{a.name}</b>. <Plain text={a.describe} /> {RISK.find(([r]) => r === a.risk)?.[1]}.</li>)}</ul></details>}
      <span className="mt-2 flex gap-4 text-[13px]">
        {t.kind === 'mcp' && ['review', 'changed', 'off'].includes(t.status) && <button type="button" className={css.text} disabled={busy} onClick={() => change({ what: 'again' })}>Look again</button>}
        {t.canGoBack && <button type="button" className={css.text} disabled={busy} onClick={() => change({ what: 'back' })}>Go back to the last version</button>}
        <button type="button" className={css.text} disabled={busy} onClick={() => { if (window.confirm(`Remove ${t.name}? Coworkers can no longer use it.`)) change({ what: 'remove' }) }}>Remove</button>
      </span>
    </li>
  )
}
