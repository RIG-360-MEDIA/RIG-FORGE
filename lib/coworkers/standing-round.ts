/** What a worker does every half minute for work that goes on by itself. One part that breaks does not stop the others. */
import { randomUUID } from 'node:crypto'

import { wakeDue } from './again'
import type { CoworkerDb, Query } from './db'
import { stillAlive, watchOver, WATCH_EVERY_MS } from './overseer'
import { ringDue } from './reminders'
import { HOURLY_MS, skillRound } from './skill-round'

export function standingRound(db: CoworkerDb, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>, onError: (part: string, error: unknown) => void, now: () => number = Date.now): () => Promise<void> {
  const worker = randomUUID()
  // The first watch waits a little: after a restart much is late only because nothing ran.
  let watched = now()
  let hourly = 0
  return async () => {
    const at = new Date(now())
    const parts: Array<[string, () => Promise<unknown>]> = [['alive', () => stillAlive(db, worker, at)], ['look again', () => wakeDue(db, at, stillHere)], ['reminders', () => ringDue(db, at, stillHere)]]
    if (at.getTime() - watched >= WATCH_EVERY_MS) { watched = at.getTime(); parts.push(['watch', () => watchOver(db, at)]) }
    if (at.getTime() - hourly >= HOURLY_MS) { hourly = at.getTime(); parts.push(['skills', () => skillRound(db, at, stillHere, onError)]) }
    for (const [part, run] of parts) await run().catch((e: unknown) => onError(part, e))
  }
}
