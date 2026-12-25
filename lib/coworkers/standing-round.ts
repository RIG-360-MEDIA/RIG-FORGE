/** What a worker does every half minute for work that goes on by itself. One part that breaks does not stop the others. */
import { randomUUID } from 'node:crypto'

import { wakeDue } from './again'
import { boardRound } from './board-round'
import type { CoworkerDb, Query } from './db'
import { bookRound, type Words } from './library-learn'
import { stillAlive, watchOver, WATCH_EVERY_MS } from './overseer'
import { ringDue } from './reminders'
import { HOURLY_MS, skillRound } from './skill-round'
import { wakeByWhatCame } from './wake-when'
import { weekRound } from './week-round'

export function standingRound(db: CoworkerDb, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>, onError: (part: string, error: unknown) => void, now: () => number = Date.now, words?: Words, mayWork: () => Promise<boolean> = async () => true): () => Promise<void> {
  const worker = randomUUID()
  // The first watch waits a little: after a restart much is late only because nothing ran.
  let watched = now()
  let hourly = 0
  let reading = false
  return async () => {
    // After an older copy was put back nothing starts by itself until everything is right again.
    if (!(await mayWork())) return
    const at = new Date(now())
    const parts: Array<[string, () => Promise<unknown>]> = [['alive', () => stillAlive(db, worker, at)], ['look again', () => wakeDue(db, at, stillHere)], ['woken by what came', () => wakeByWhatCame(db, at, stillHere)], ['reminders', () => ringDue(db, at, stillHere)], ['work boards', () => boardRound(db, at, stillHere)]]
    if (at.getTime() - watched >= WATCH_EVERY_MS) { watched = at.getTime(); parts.push(['watch', () => watchOver(db, at)]) }
    if (at.getTime() - hourly >= HOURLY_MS) { hourly = at.getTime(); parts.push(['skills', () => skillRound(db, at, stillHere, onError)], ['the round of the week', () => weekRound(db, at, stillHere)]) }
    // Taking the words out of a long file takes a while, and the other parts must not wait for it.
    if (words && !reading) {
      reading = true
      void bookRound(db, words, stillHere, at, mayWork).catch((e: unknown) => onError('documents', e)).finally(() => { reading = false })
    }
    for (const [part, run] of parts) await run().catch((e: unknown) => onError(part, e))
  }
}
