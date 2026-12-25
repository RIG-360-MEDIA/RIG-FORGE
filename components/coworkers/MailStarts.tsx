'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { NotesView } from '@/lib/coworkers/mail-notes'
import type { HeldView, MailStartView } from '@/lib/coworkers/mail-starts'

import { api, type Choices, type Sent } from './api'
import { LINE, Plain, SOFT, Small, Trouble, useLoad, when } from './bits'
import css from './coworkers.module.css'
import { NO_MAIL } from './reasons'

type Row = Sent<MailStartView>
type Held = Sent<HeldView>
const WHY: Record<Held['why'], (h: Held) => string> = {
  'not-proven': (h) => `It says it comes from ${h.from}. Google could not confirm that.`,
  'answers-itself': () => 'It looks like an answer some program sent by itself.',
  'too-many-today': () => 'Ten jobs were already begun by email today.',
}
interface Draft { from: string; words: string; goal: string; coworkerId: string; modelId: string; projectId: string }
const quoted = (w: string): string => w.trim().split(/\s+/).map((x) => `"${x}"`).join(' and ')
/** The whole rule as one sentence, before it is saved. People must read what they agree to. */
const says = (d: Draft, name: string): string => `When an email from ${d.from.startsWith('@') ? `anybody at ${d.from.slice(1)}` : d.from}${d.words.trim() ? ` with ${quoted(d.words)} in the subject` : ''} comes, ${name} begins this job: ${d.goal.trim()}`

/** Emails that begin a job, and those nobody opened because something about them was not right. */
export default function MailStarts({ choices, onJob }: { choices: Choices; onJob: (id: string) => void }) {
  const { data, busy, error, act } = useLoad<{ starts: Row[]; held: Held[] }>('mail-starts')
  const notes = useLoad<Sent<NotesView>>('mail-notes')
  const own = choices.models.filter((m) => m.private)
  const [draft, setDraft] = useState<Draft | null>(null)
  const save = async (d: Draft) => { if (await act(() => api('mail-starts', { from: d.from.trim(), words: d.words.trim() || null, goal: d.goal, coworkerId: d.coworkerId, modelId: d.modelId, projectId: d.projectId || null }))) setDraft(null) }
  const nameOf = (id: string) => choices.coworkers.find((c) => c.id === id)?.name ?? 'A coworker'
  const held = [...(data?.held ?? [])]
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">An email can begin a job. Such a job always asks before it sends or changes anything.</p>
      <Trouble words={error ?? notes.error} />
      {(held.length > 0 || (notes.data?.held.length ?? 0) > 0) && (
        <section aria-label="Emails that wait for you" className="mt-5">
          <h3 className="font-semibold">These wait for you</h3>
          <p className={SOFT}>Nobody has opened them.</p>
          <ul className="flex flex-col">
            {held.map((h) => (
              <li key={h.mailId} className={LINE}>
                <p className="break-words font-medium"><Plain text={h.subject || 'No subject'} /></p>
                <p className="break-words text-sm text-[color:var(--soft)]"><Plain text={WHY[h.why](h)} /> {when(h.at)}</p>
                <p className={SOFT}>It would begin: {h.goal}</p>
                <span className="mt-2 flex flex-wrap gap-2"><button type="button" className={css.pill} disabled={busy} onClick={() => void act(async () => onJob((await api<{ id: string }>('mail-starts/held', { mailId: h.mailId, start: true })).id))}>Start the job anyway</button><button type="button" className={css.pill} disabled={busy} onClick={() => void act(() => api('mail-starts/held', { mailId: h.mailId, start: false }))}>Put away</button></span>
              </li>
            ))}
            {notes.data?.held.map((h) => (
              <li key={h.mailId} className={LINE}>
                <p className="break-words text-sm">Somebody else answered a note that was sent to you. It says it comes from <Plain text={h.from} />, {when(h.at)}. Their words do not go into your job.</p>
                <span className="mt-2 flex flex-wrap gap-2"><button type="button" className={css.pill} onClick={() => onJob(h.jobId)}>Open the job</button><button type="button" className={css.pill} disabled={notes.busy} onClick={() => void notes.act(() => api('mail-notes/held', { mailId: h.mailId }))}>Put away</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!draft && <button type="button" className={cn(css.pill, css.solid, 'mt-5')} disabled={own.length === 0} onClick={() => setDraft({ from: '', words: '', goal: '', coworkerId: choices.coworkers[0]?.id ?? '', modelId: own[0]!.id, projectId: '' })}>New rule for emails</button>}
      {own.length === 0 && <p className={cn(SOFT, 'mt-2')}>This needs an AI model in our own office. None is on.</p>}
      {draft && (
        <form className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void save(draft) }}>
          <label className={css.label}>Emails from<input autoFocus required maxLength={254} className={css.field} placeholder="ravi@sharma.example, or @sharma.example for the whole company" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
          <label className={css.label}>Only with these words in the subject (may stay empty)<input maxLength={200} className={css.field} placeholder="drawing revision" value={draft.words} onChange={(e) => setDraft({ ...draft, words: e.target.value })} /></label>
          <label className={css.label}>What should get done?<textarea required rows={3} maxLength={8000} className={css.field} placeholder="Compare the new drawing with the last one and list what changed" value={draft.goal} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={css.label}>Who<select className={css.field} value={draft.coworkerId} onChange={(e) => setDraft({ ...draft, coworkerId: e.target.value })}>{choices.coworkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            {choices.projects.length > 0 && <label className={css.label}>Project<select className={css.field} value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}><option value="">No project</option>{choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
            {own.length > 1 && <label className={css.label}>AI model<select className={css.field} value={draft.modelId} onChange={(e) => setDraft({ ...draft, modelId: e.target.value })}>{own.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
          </div>
          {draft.from.trim() && draft.goal.trim() && <p aria-live="polite" className={cn(css.block, 'max-w-none text-sm')}>{says(draft, nameOf(draft.coworkerId))}</p>}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Save</button><button type="button" className={css.pill} onClick={() => setDraft(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-2 flex flex-col">
        {data?.starts.map((s) => (
          <li key={s.id} className={cn(LINE, 'flex items-start gap-3')}>
            <div className="min-w-0 flex-1">
              <p className="break-words">{s.says}</p>
              {s.lastAt && <p className={SOFT}>Last time {when(s.lastAt)}</p>}
              {s.reason && <p className="text-[13px] font-medium">Nobody looks at these emails now. {NO_MAIL[s.reason] ?? 'It is paused.'}</p>}
              <span className="text-[13px]"><Small off={busy} sure="Remove this rule?" onClick={() => void act(() => api('mail-starts/remove', { id: s.id }))}>Remove</Small></span>
            </div>
            <input type="checkbox" role="switch" aria-label={`On: ${s.says}`} className={css.switch} checked={s.status === 'on'} disabled={busy} onChange={(e) => void act(() => api('mail-starts/turn', { id: s.id, on: e.target.checked }))} />
          </li>
        ))}
      </ul>
    </>
  )
}
