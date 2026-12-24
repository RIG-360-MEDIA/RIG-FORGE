'use client'

import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { cn } from '@/components/ui/cn'

import css from './admin.module.css'
import { addDevice, api, ApiError } from './api'
import { useLastWords } from './lastWords'

/** Dates arrive as text. */
export type Text<T> = T extends Date ? string : T extends Array<infer U> ? Array<Text<U>> : T extends object ? { [K in keyof T]: Text<T[K]> } : T

const WORDS: Record<string, string> = {
  'not-allowed': 'Only an admin can do this.',
  'only-the-head': 'Only the head of your company can do this.',
  'on-hold': 'Something here is kept on purpose. Let it go first.',
  'still-open': 'This job still runs. Stop it first.',
  'out-of-range': 'This time is too short or too long.',
  'content-changed': 'This changed in the meantime. Look at it again, then press once more.',
  'wrong-name': 'The name is not written the same way. Look at it again.',
  'files-not-taken': 'Take every file first, or say that you do not want them.',
  'not-ready': 'The files are not ready yet.',
  'not-found': 'This is no longer here.',
  yourself: 'You cannot do this for yourself. Ask another admin.',
  'no-such-colleague': 'One of the people you chose does not work here any more. Choose someone else.',
  'too-many-today': 'You sent 20 reports today. Go on tomorrow.',
  'too-long': 'This is too long to send. Take a tick away.',
  'bad-time': 'Choose between 1 and 72 hours.',
  'say-why': 'Write a few words why.',
  'already-open': 'RIG may look at this job already.',
  'too-many': 'RIG may look at 20 jobs already. End one first.',
  'check-failed': 'Your device could not confirm that it was you. Nothing was done.',
  restoring: 'An older copy of Forge is being put right. Try again in a few minutes.',
  empty: 'Fill in every field.',
  'hidden-letters': 'There are hidden letters in this. Type it by hand.',
  'no-program-path': 'This is not the place of a program. It begins with C:\\ and ends with .exe.',
  'not-in-program-files': 'Only programs under C:\\Program Files can be added. There only an administrator of the PC can change them.',
  'never-a-program': 'This program can never be used by a coworker. Browsers, consoles, settings, remote control and password managers are closed to them.',
  'known-already': 'This program is on the list already.',
  'too-many-programs': 'There are 30 programs already. Take one away first.',
  'firm-leaves': 'Everything of your company is being deleted, so nothing new is taken.',
}
/** The same way to the server as the page has, with the words of these screens. */
export async function ask<T>(path: string, body?: unknown): Promise<T> {
  try {
    return await api<T>(path, body)
  } catch (e) {
    throw e instanceof ApiError && WORDS[e.why] ? new Error(WORDS[e.why]) : e
  }
}

/** Fingerprint, face or PIN, for exactly what was shown and nothing else. A first device is added on the way. */
export async function confirmed(shown: { id: string; hash: string }): Promise<{ stepUpId: string; assertion: unknown }> {
  const { devices } = await api<{ devices: unknown[] }>('choices')
  if (devices.length === 0) await addDevice()
  const { stepUpId, options } = await api<{ stepUpId: string; options: unknown }>('yes/begin', { shown: [shown] })
  const P = (typeof PublicKeyCredential === 'undefined' ? {} : PublicKeyCredential) as unknown as { parseRequestOptionsFromJSON?: (o: unknown) => PublicKeyCredentialRequestOptions }
  if (!P.parseRequestOptionsFromJSON) throw new Error('This browser is too old to confirm that it is you. Update it, or use Chrome or Edge.')
  try {
    const made = await navigator.credentials.get({ publicKey: P.parseRequestOptionsFromJSON(options) })
    return { stepUpId, assertion: (made as unknown as { toJSON: () => unknown }).toJSON() }
  } catch {
    throw new Error('The check was cancelled or did not work. Nothing was done.')
  }
}

/** Saves a file that the server gives only on a press, because taking it is written down. */
export async function takeFile(path: string, body: unknown): Promise<void> {
  const res = await fetch(`/api/coworkers/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error('The file could not be taken. Try again.')
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'file'
  const at = URL.createObjectURL(await res.blob())
  Object.assign(document.createElement('a'), { href: at, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(at), 60_000)
}

/** What the server says, loaded again after each action and, when asked, every few seconds. */
export function useLoad<T>(path: string, everyMs = 0): { data: T | null; error: string | null; load: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const load = useCallback(() => ask<T>(path).then((d) => { setData(d); setLost(null) }, (e: Error) => setLost(e.message)), [path])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (everyMs === 0) return; const t = setInterval(() => void load(), everyMs); return () => clearInterval(t) }, [load, everyMs])
  return { data, error: lost, load }
}

/** One action at a time. Its problem stays in plain words until the next try. */
export function useDo(after: () => unknown): { busy: boolean; error: string | null; run: (fn: () => Promise<unknown>) => Promise<boolean>; /** Takes the last refusal away, once the person corrects what it was about. */ calm: () => void } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = useLastWords(error)
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await fn(); return true } catch (e) { const words = e instanceof Error ? e.message : 'Something went wrong. Nothing was done.'; setError(words); refused(words); return false } finally { setBusy(false); void after() }
  }
  return { busy, error, run, calm: () => setError(null) }
}

export function when(at: string): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? `today ${time}` : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
}
export const count = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-IN')} ${many}`)

export const Quiet = ({ children }: { children: ReactNode }) => <p className="text-sm text-[color:var(--soft)]">{children}</p>
export const Head = ({ children }: { children: ReactNode }) => <h3 className="mb-1 mt-9 text-[1.05rem] font-semibold first:mt-0">{children}</h3>
export const Problem = ({ words }: { words: string | null }) => (words ? <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{words}</p> : null)
export const Opening = ({ error }: { error: string | null }) => (error ? <Problem words={error} /> : <p role="status" className="text-sm text-[color:var(--soft)]">Opening</p>)
export const Row = ({ name, says, children }: { name: ReactNode; says?: ReactNode; children?: ReactNode }) => (
  <li className={css.line}><span className="min-w-[12rem] flex-1"><span className="block font-medium [overflow-wrap:anywhere]">{name}</span>{says && <span className="block text-[13px] text-[color:var(--soft)] [overflow-wrap:anywhere]">{says}</span>}</span>{children}</li>
)
export function Fold({ name, open = false, children }: { name: string; open?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open)
  // It opens by itself when something begins in there, and never closes under someone's hands.
  useEffect(() => { if (open) setShown(true) }, [open])
  return <details className="mt-6" open={shown} onToggle={(e) => setShown(e.currentTarget.open)}><summary className={css.fold}><ChevronRight size={16} aria-hidden="true" />{name}</summary><div className="mt-3">{children}</div></details>
}
interface PickProps { label: string; value: string; first: string | null; from: ReadonlyArray<{ id: string; name: string }>; onPick: (id: string) => void }
export const Pick = ({ label, value, first, from, onPick }: PickProps) => (
  <label className={cn(css.label, 'min-w-[12rem] flex-1')}>{label}
    <select className={css.field} value={value} onChange={(e) => onPick(e.target.value)}>{first !== null && <option value="">{first}</option>}{from.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
  </label>
)
interface SureProps { name: string; sure: string; yes: string; busy: boolean; danger?: boolean; disabled?: boolean; onYes: () => void }
/** Asks once more at the same place, in words that say what happens. */
export function Sure({ name, sure, yes, busy, danger, disabled, onYes }: SureProps) {
  const [asked, setAsked] = useState(false)
  if (!asked) return <button type="button" className={cn(css.pill, danger && css.danger)} disabled={busy || disabled} onClick={() => setAsked(true)}>{name}</button>
  return (
    <div role="group" aria-label={name} className={cn(css.warn, 'flex flex-wrap items-center gap-3')}>
      <span className="min-w-[12rem] flex-1 text-sm">{sure}</span>
      <button type="button" className={cn(css.pill, danger ? css.danger : css.solid)} disabled={busy} onClick={() => { setAsked(false); onYes() }}>{yes}</button>
      <button type="button" className={css.pill} disabled={busy} onClick={() => setAsked(false)}>No</button>
    </div>
  )
}
