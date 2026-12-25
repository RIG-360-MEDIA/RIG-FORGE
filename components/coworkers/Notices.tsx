'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api, type Choices } from './api'
import { useAct } from './bits'
import css from './coworkers.module.css'
import { QuietOffers } from './Offers'
import MailNotes from './MailNotes'
import { canNote, setNote, wantsNote } from './deskNote'

const WAYS: Array<[Choices['notices'], string, string]> = [
  ['all', 'Everything', 'When something needs you, and when a job ends.'],
  ['needed', 'Only when I am needed', 'When something waits for you or went wrong.'],
  ['none', 'Nothing', 'You look yourself. Jobs still wait for your yes.'],
]

/** How often coworkers may call for the person: the bell in Forge, and a note on this PC. */
export default function Notices({ choices, onChanged }: { choices: Choices; onChanged: () => void }) {
  const { busy, error, act } = useAct(onChanged)
  const [note, setOn] = useState(false)
  const [refused, setRefused] = useState(false)
  useEffect(() => { setOn(wantsNote(choices.me)) }, [choices.me])
  const turn = async (on: boolean) => { const ok = await setNote(choices.me, on); setRefused(!ok); setOn(ok && on) }
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">When may they call for you?</legend>
        {WAYS.map(([id, name, what]) => (
          <button key={id} type="button" className={css.choice} aria-pressed={choices.notices === id} disabled={busy} onClick={() => void act(() => api('notices', { notices: id }))}>
            <span className="min-w-0 flex-1"><span className="block">{name}</span><span className="block text-[13px] text-[color:var(--soft)]">{what}</span></span>
          </button>
        ))}
      </fieldset>
      {error && <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">{error}</p>}
      {canNote() && (
        <label className={cn('mt-6 flex items-start gap-3', choices.notices === 'none' && 'opacity-50')}>
          <input type="checkbox" role="switch" className={css.switch} checked={note} disabled={choices.notices === 'none'} onChange={(e) => void turn(e.target.checked)} />
          <span><span className="block">Also a note on this PC</span><span className="block text-[13px] text-[color:var(--soft)]">While Forge is open in another tab. It never shows what the job is about.</span></span>
        </label>
      )}
      {refused && <p role="alert" className="mt-2 text-sm text-[color:var(--bad)]">Your browser does not allow notes from Forge. Allow them beside the address, then try again.</p>}
      <MailNotes />
      <QuietOffers />
    </>
  )
}
