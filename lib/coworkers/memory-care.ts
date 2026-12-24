/** What memory needs done by itself, a little at a time, by the worker: forgotten things wiped from jobs that ended, a card for each, what the person had changed in drafts, the small questions of the week, and learning from a talk when nobody needs the model. */
import type { CoworkerDb } from './db'
import { weekRound } from './memory-week'
import { makeCards } from './memory-card'
import { findHabits } from './memory-habit'
import { learnOnce, type LearnConfig } from './memory-learn'
import type { Notes } from './notes'
import { wipeJobs, wipeWhatEnded } from './memory-wipe'

export interface CareConfig extends Partial<Pick<LearnConfig, 'ask' | 'lookMs'>> { db: CoworkerDb; notes?: Pick<Notes, 'learned' | 'forget' | 'markRight'>; now?: () => number }

export function memoryCare(cfg: CareConfig): () => Promise<void> {
  const now = cfg.now ?? Date.now
  const weeks = cfg.notes ? weekRound({ db: cfg.db, notes: cfg.notes, now }) : null
  return async () => {
    // A fault in the wiping is told, but it does not stop the rest.
    const faults: unknown[] = []
    for (const wipe of [wipeJobs, wipeWhatEnded]) await wipe(cfg.db, now).catch((e: unknown) => { faults.push(e) })
    await makeCards(cfg.db)
    await findHabits(cfg.db, new Date(now()))
    await weeks?.().catch((e: unknown) => { faults.push(e) })
    if (cfg.notes && cfg.ask) await learnOnce({ db: cfg.db, notes: cfg.notes, ask: cfg.ask, now, lookMs: cfg.lookMs })
    if (faults.length > 0) throw faults[0]
  }
}
