import { X } from 'lucide-react'

import css from './coworkers.module.css'
import { type Mark, MOST_MARKS, MOST_NOTE, placeWords } from './marks'

interface MarkListProps { marks: readonly Mark[]; busy: boolean; onNote: (id: number, note: string) => void; onRemove: (id: number) => void; onWhole: () => void; onSend: () => void; ready: number }

/** The notes to the marks, by number, and one button that sends them all together. */
export default function MarkList({ marks, busy, onNote, onRemove, onWhole, onSend, ready }: MarkListProps) {
  return (
    <form aria-label="Your notes" className={css.notes} onSubmit={(e) => { e.preventDefault(); if (ready > 0) onSend() }}>
      {marks.length === 0 ? <p className="text-sm text-[color:var(--soft)]">Click the place that is wrong, then write what it should be.</p> : (
        <ol className="flex flex-col gap-2">
          {marks.map((m, i) => (
            <li key={m.id} className="flex items-center gap-2.5">
              <span className={css.number} aria-hidden="true">{i + 1}</span>
              <label className="min-w-0 flex-1 text-[13px] text-[color:var(--soft)]"><span className="mb-1.5 block truncate">{placeWords(m.at)}</span>
                <input autoFocus maxLength={MOST_NOTE} value={m.note} placeholder="What should it be?" className={css.field} onChange={(e) => onNote(m.id, e.target.value)} />
              </label>
              <button type="button" className={css.round} aria-label={`Remove note ${i + 1}`} onClick={() => onRemove(m.id)}><X size={15} aria-hidden="true" /></button>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={`${css.pill} ${css.solid}`} disabled={busy || ready === 0}>{busy ? 'Sending' : ready === 1 ? 'Send 1 note' : ready > 1 ? `Send ${ready} notes` : 'Send'}</button>
        {marks.length < MOST_MARKS ? <button type="button" className={`${css.text} text-sm`} onClick={onWhole}>Note on the whole file</button> : <span className="text-[13px] text-[color:var(--soft)]">{MOST_MARKS} at a time. Send these first.</span>}
      </div>
    </form>
  )
}
