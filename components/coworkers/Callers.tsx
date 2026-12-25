'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { CallerView, CallView } from '@/lib/coworkers/callers'

import { api, type Choices, type Sent } from './api'
import { LINE, Plain, SOFT, Small, Trouble, useLoad, useShowOnce, when } from './bits'
import css from './coworkers.module.css'

type Row = Sent<CallerView>
type Call = Sent<CallView>
interface Fit { field: string; is: 'same' | 'not' | 'has'; value: string }
interface Draft { name: string; goal: string; coworkerId: string; projectId: string; fits: Fit[]; thing: string; askMe: boolean }
const IS: Record<Fit['is'], string> = { same: 'is', not: 'is not', has: 'has' }
const STATE: Record<Row['status'], string> = { proposed: 'Waits for an admin', on: 'On', paused: 'Paused' } as Record<Row['status'], string>

/** What came in at one address. The words were sent by another program, so they are only shown, never followed. */
function Calls({ id, onJob }: { id: string; onJob: (id: string) => void }) {
  const { data, busy, error, act } = useLoad<{ calls: Call[] }>(`callers?id=${encodeURIComponent(id)}`)
  const press = (c: Call, what: 'start' | 'drop') => void act(async () => { const r = await api<{ jobId?: string | null }>('callers', { what, id: c.id }); if (r.jobId) onJob(r.jobId) })
  return (
    <div className="mt-2">
      <Trouble words={error} />
      {data?.calls.length === 0 && <p className={SOFT}>Nothing has come in yet.</p>}
      <ul className="flex flex-col gap-3">
        {data?.calls.map((c) => (
          <li key={c.id} className="text-sm">
            <p>{when(c.at)}: {c.words}{c.about && <> · <Plain text={c.about} /></>}</p>
            {c.sent !== null && <details><summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>What was sent</summary><pre className={cn(css.back, 'ml-0')} tabIndex={0}><Plain text={c.sent} /></pre></details>}
            <span className="flex flex-wrap gap-x-4 text-[13px]">
              {c.jobId && <Small onClick={() => onJob(c.jobId!)}>Open the job</Small>}
              {c.state === 'held' && <><Small off={busy} onClick={() => press(c, 'start')}>Start this job</Small><Small off={busy} onClick={() => press(c, 'drop')}>Leave it out</Small></>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Key({ made, onClose }: { made: { path: string; key: string }; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const address = `${window.location.origin}${made.path}`
  return (
    <section aria-label="The key" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')}>
      <p className="font-semibold">Copy this key now. It is shown only this one time.</p>
      <code className="break-all rounded-xl bg-[color:var(--bubble)] p-3 text-sm">{made.key}</code>
      <span className="flex flex-wrap gap-2"><button type="button" className={cn(css.pill, css.solid)} onClick={() => void navigator.clipboard.writeText(made.key).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy the key'}</button><button type="button" className={css.pill} onClick={onClose}>I have it</button></span>
      <details className="text-sm"><summary className={cn(css.text, 'w-fit cursor-pointer')}>For the person who sets up the other program</summary>
        <div className="flex flex-col gap-2 pt-2">
          <p className="break-all">Send JSON of up to 64 KB with POST to {address}</p>
          <p>It needs three headers, as in “Standard Webhooks”:</p>
          <ul className="list-disc pl-5"><li>webhook-id: its own number for this call. The same number twice is one job.</li><li>webhook-timestamp: the time in seconds, at most 5 minutes off.</li><li>webhook-signature: “v1,” and the base64 of HMAC-SHA256 over id.timestamp.body, made with the key.</li></ul>
          <p>Answers: 202 taken, 429 too many (try again later), 400 not JSON, 404 for everything else.</p>
        </div>
      </details>
    </section>
  )
}

/** Addresses another program can call to begin one of the person's jobs. */
export default function Callers({ choices, first, onJob }: { choices: Choices; first?: string; onJob: (id: string) => void }) {
  const { data, busy, error, act } = useLoad<{ isAdmin: boolean; callers: Row[] }>('callers')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [made, setMade] = useState<{ path: string; key: string } | null>(null)
  const [open, setOpen] = useState<string | null>(first ?? null)
  useShowOnce(first, data !== null)
  const press = (what: string, id: string) => void act(async () => { const r = await api<{ path?: string; key?: string }>('callers', { what, id }); if (r.key) setMade({ path: r.path ?? data?.callers.find((c) => c.id === id)?.path ?? '', key: r.key }) })
  const save = async (d: Draft) => {
    const caller = { name: d.name, goal: d.goal, coworkerId: d.coworkerId, modelId: null, projectId: d.projectId || null, fits: d.fits.filter((f) => f.field.trim() && f.value.trim()), thing: d.thing.trim() || null, askMe: d.askMe }
    if (await act(async () => setMade(await api<{ path: string; key: string }>('callers', { what: 'add', caller })))) setDraft(null)
  }
  const fit = (i: number, more: Partial<Fit>) => setDraft((d) => d && { ...d, fits: d.fits.map((f, n) => (n === i ? { ...f, ...more } : f)) })
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">Another program can begin a job here, such as your tender portal. An address cannot be changed later, only ended and made new.</p>
      <Trouble words={error} />
      {made && <Key made={made} onClose={() => setMade(null)} />}
      {!draft && <button type="button" className={cn(css.pill, css.solid, 'mt-5')} onClick={() => setDraft({ name: '', goal: '', coworkerId: choices.coworkers[0]?.id ?? '', projectId: '', fits: [], thing: '', askMe: true })}>New address</button>}
      {draft && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save(draft) }}>
          <label className={css.label}>Name<input autoFocus required maxLength={60} className={css.field} placeholder="Tender portal" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className={css.label}>What should get done when it calls?<textarea required rows={3} maxLength={8000} className={css.field} placeholder="Read the new tender and say whether it fits us" value={draft.goal} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={css.label}>Who<select className={css.field} value={draft.coworkerId} onChange={(e) => setDraft({ ...draft, coworkerId: e.target.value })}>{choices.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            {choices.projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}><option value="">No project</option>{choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          </div>
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={draft.askMe} onChange={(e) => setDraft({ ...draft, askMe: e.target.checked })} />Ask me before each job begins</label>
          <details><summary className={cn(css.text, 'w-fit cursor-pointer text-[13px]')}>More choices</summary>
            <div className="flex flex-col gap-3 pt-2">
              {draft.fits.map((f, i) => (
                <div key={i} role="group" aria-label={`Only when, line ${i + 1}`} className="grid grid-cols-[1fr_auto_1fr] gap-2">
                  <input aria-label="Field" maxLength={200} className={css.field} placeholder="tender.city" value={f.field} onChange={(e) => fit(i, { field: e.target.value })} />
                  <select aria-label="How it must fit" className={css.field} value={f.is} onChange={(e) => fit(i, { is: e.target.value as Fit['is'] })}>{Object.entries(IS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
                  <input aria-label="Value" maxLength={200} className={css.field} placeholder="Pune" value={f.value} onChange={(e) => fit(i, { value: e.target.value })} />
                </div>
              ))}
              {draft.fits.length < 5 && <button type="button" className={cn(css.text, 'self-start text-[13px]')} onClick={() => setDraft({ ...draft, fits: [...draft.fits, { field: '', is: 'same', value: '' }] })}>Only when something in the call fits</button>}
              <label className={css.label}>The field that says what a call is about (may stay empty)<input maxLength={200} className={css.field} placeholder="tender.number" value={draft.thing} onChange={(e) => setDraft({ ...draft, thing: e.target.value })} /></label>
              <p className={SOFT}>Calls about the same thing go one after the other.</p>
            </div>
          </details>
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Make the address</button><button type="button" className={css.pill} onClick={() => setDraft(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-2 flex flex-col">
        {data?.callers.map((c) => (
          <li key={c.id} id={`at-${c.id}`} className={LINE}>
            <h3 className="break-words font-semibold">{c.name}{!c.mine && <span className="font-normal text-[color:var(--soft)]"> · {c.person}</span>}</h3>
            <p className="break-words text-sm">{c.goal}</p>
            <p className={SOFT}>{[STATE[c.status], c.project, `${c.today} today`, c.held > 0 && `${c.held} waiting for you`, c.askMe && 'asks before each job', c.thing && `one at a time for ${c.thing}`].filter(Boolean).join(' · ')}</p>
            {c.fits.length > 0 && <p className={SOFT}>Only when {c.fits.map((f) => `${f.field} ${IS[f.is]} ${f.value}`).join(' and ')}</p>}
            {c.pausedByAdmin && <p className="text-[13px] font-medium">An admin paused it. Only an admin can switch it on again.</p>}
            {c.needsKey && <p className="text-[13px] font-medium">Its old key no longer works. {c.mine ? 'Make a new key' : 'Its person has to make a new key'} before it can be used.</p>}
            <p className="break-all text-[13px] text-[color:var(--faint)]">{c.path}</p>
            <span className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
              {c.status === 'proposed' && data.isAdmin && <Small off={busy} onClick={() => press('accept', c.id)}>Allow it</Small>}
              {c.mine && <Small onClick={() => setOpen(open === c.id ? null : c.id)}>What came in</Small>}
              {(c.mine || data.isAdmin) && c.status === 'on' && <Small off={busy} onClick={() => press('pause', c.id)}>Pause</Small>}
              {(c.mine || data.isAdmin) && c.status === 'paused' && !c.needsKey && (!c.pausedByAdmin || data.isAdmin) && <Small off={busy} onClick={() => press('resume', c.id)}>Switch on again</Small>}
              {c.mine && <Small off={busy} sure="Make a new key? The old one stops working at once." onClick={() => press('new-key', c.id)}>New key</Small>}
              <Small off={busy} sure="End this address for good?" onClick={() => press('end', c.id)}>End</Small>
            </span>
            {open === c.id && c.mine && <Calls id={c.id} onJob={onJob} />}
          </li>
        ))}
      </ul>
    </>
  )
}
