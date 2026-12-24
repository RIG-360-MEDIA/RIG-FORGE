import { api } from './api'
import { Trouble, useLoad } from './bits'
import css from './coworkers.module.css'
import { NO_MAIL } from './reasons'

type Mode = 'off' | 'short' | 'whole'
const WAYS: Array<[Mode, string, string]> = [['off', 'No', 'Only the bell in Forge.'], ['short', 'Yes, without details', 'It says that something waits, and nothing of what it is about.'], ['whole', 'Yes, with the task and the question', 'So you can read it on the way.']]

/** An email to the person's own address when a job waits and nobody looks. */
export default function MailNotes() {
  const { data, busy, error, act } = useLoad<{ mode: Mode; why: string | null }>('mail-notes')
  if (!data) return <Trouble words={error} />
  return (
    <fieldset className="mt-8 flex flex-col gap-2">
      <legend className="mb-2 font-semibold">Email me when a coworker waits for me and I have not looked for ten minutes</legend>
      {WAYS.map(([id, name, what]) => <button key={id} type="button" className={css.choice} aria-pressed={data.mode === id} disabled={busy} onClick={() => void act(() => api('mail-notes', { mode: id }))}><span className="min-w-0 flex-1"><span className="block">{name}</span><span className="block text-[13px] text-[color:var(--soft)]">{what}</span></span></button>)}
      <p className="text-[13px] text-[color:var(--soft)]">From your own mailbox to your own address. You always give your yes here, never by email.</p>
      {data.why && <p role="status" className="text-sm">No email goes out: {NO_MAIL[data.why] ?? 'the last one could not be sent.'}</p>}
      <Trouble words={error} />
    </fieldset>
  )
}
