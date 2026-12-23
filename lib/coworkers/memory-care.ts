/** What memory needs done by itself, a little at a time, by the worker: forgotten things wiped from jobs that ended. */
import type { CoworkerDb } from './db'
import { wipeJobs } from './memory-wipe'

export interface CareConfig { db: CoworkerDb; now?: () => number }

export function memoryCare(cfg: CareConfig): () => Promise<void> {
  const now = cfg.now ?? Date.now
  return async () => {
    await wipeJobs(cfg.db, now)
  }
}
