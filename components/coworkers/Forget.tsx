'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { NotePlaces } from '@/lib/coworkers/memory-forget'

import { api, type Note } from './api'
import { Plain, SOFT, Trouble } from './bits'
import css from './coworkers.module.css'

const KEPT: Record<NotePlaces['kept'][number]['kind'], (name: string) => string> = {
  caller: (n) => `The address "${n}" that starts a job`, call: (n) => `A call from "${n}" that still waits for you`, 'ask-first': (n) => `Your rule "ask me first" for ${n}`, word: (n) => `The word "${n}" for the microphone`,
  recording: (n) => `The recording "${n}"`, computer: (n) => `The PC "${n}": the name of a folder on it`, 'mail-rule': (n) => `Your rule for emails from ${n}`, mail: (n) => `An email from ${n} that was held back`,
  answer: (n) => `You wait for an answer from ${n}`, skill: (n) => `Your skill "${n}", or an older version of it`, book: (n) => `The document "${n}" that was learned`, board: (n) => `The board "${n}"`, reminder: (n) => `The reminder "${n}" with a date`,
  'repeat-file': (n) => `The file "${n}" that goes with a repeating job`, 'folder-file': (n) => `The file "${n}" in your coworkers’ folder`, recipe: (n) => `The ready steps "${n}" for a website`, 'sign-in': (n) => `Your sign-in that is kept for ${n}`, register: (n) => `The register "${n}", or an earlier state of a row in it`,
}
const many = (n: number, one: string, more: string): string => (n === 1 ? one : `${n} ${more}`)

/** Every place that stays as it is, in the words of the page. */
export const staysIn = (p: NotePlaces): string[] => [
  ...p.kept.map((k) => KEPT[k.kind](k.name)), ...p.files.map((f) => `The file "${f}"`), ...p.repeats.map((r) => `The repeating job "${r.goal}"`), ...p.otherNotes.map((n) => `The note "${n.topic}"`),
  ...p.coworkers.map((c) => `The coworker "${c}"`), ...p.pages.map((x) => `The watched page ${x}`), ...p.reminders.map((r) => `The line "${r}" that is said when something comes up`),
]

/** First where it stands, then one press. What Forge cannot take away is said before, not after. */
export default function Forget({ note, busy, onForget, onClose }: { note: Pick<Note, 'id' | 'topic'>; busy: boolean; onForget: () => void; onClose: () => void }) {
  const [places, setPlaces] = useState<NotePlaces | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let over = false
    api<{ places: NotePlaces }>('notes/look', { id: note.id, what: 'places' }).then((r) => { if (!over) setPlaces(r.places) }, (e: unknown) => { if (!over) setError(e instanceof Error ? e.message : 'Something went wrong.') })
    return () => { over = true }
  }, [note.id])
  const stays = places ? staysIn(places) : []
  return (
    <div role="group" aria-label={`Forget ${note.topic}`} className={cn(css.card, css.wide, 'mt-3 text-sm')}>
      <p className="font-medium">Forget &quot;<Plain text={note.topic} />&quot; for good?</p>
      {!places && !error && <p role="status" className={`mt-1 ${SOFT}`}>Looking where else it stands</p>}
      {places && (
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[color:var(--soft)]">
          {places.talks > 0 && <li>It goes from {many(places.talks, 'one talk', 'talks')} at once.</li>}
          {places.atWork > 0 && <li>It goes from {many(places.atWork, 'one job that still runs', 'jobs that still run')} when they end.</li>}
          {places.held > 0 && <li>{many(places.held, 'One talk is', 'talks are')} kept on purpose. It goes from there when that ends.</li>}
          {places.record > 0 && <li>{many(places.record, 'One line', 'lines')} of the company&apos;s record {places.record === 1 ? 'holds' : 'hold'} it. The record cannot be changed.</li>}
          {places.talks + places.atWork + places.held + places.record + stays.length === 0 && <li>It stands nowhere else.</li>}
        </ul>
      )}
      {stays.length > 0 && (
        <>
          <p className="mt-3">It also stands here:</p>
          <ul aria-label="Stays until you end it" className="mt-1 flex list-disc flex-col gap-1 pl-5">{stays.map((s, i) => <li key={i} className="break-words"><Plain text={s} /></li>)}</ul>
          <p className={`mt-1 ${SOFT}`}>These stay until you end them. When you end one, its words go too.</p>
        </>
      )}
      <Trouble words={error} />
      <span className="mt-3 flex gap-2">
        <button type="button" className={cn(css.pill, css.danger)} disabled={busy || !places} onClick={onForget}>Forget it</button>
        <button type="button" className={css.pill} onClick={onClose}>Keep it</button>
      </span>
    </div>
  )
}
