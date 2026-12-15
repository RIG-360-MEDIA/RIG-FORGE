/**
 * Nightly SHELF-PROBE replay (plan ST0.11.03 (2), ST7.02.05; M-OPS-10, TH-27, AL-24).
 *
 * Read-only: the matcher only, no answer generated, no holdout, no key.
 * - Near-miss probes: a serve is a WRONG-SERVE unless the served entry is a
 *   different entry whose slots equal the probe's slots exactly (then the
 *   shelf served the right entry for the changed question).
 * - Paraphrases: served by the source entry (or an entry with identical slots)
 *   counts to recall; served by an entry for another state / edition / use /
 *   parameter is a wrong-serve.
 * - Entries below the per-entry minimum (8 near-misses, 2 per axis) are not
 *   given to the matcher at all ("not served", RT4-15).
 * - BY-DEV / BY-VAL questions are replayed too: the number of matches is
 *   reported, and each match must be judged by the pinned judge (wrong-serve
 *   = the gold answer differs from the approved answer). Unjudged matches keep
 *   TH-27 at "not measured".
 * TH-27: 0 wrong-serves over >= 300 near-miss probes (Wilson upper 1.26%).
 */
import { wilson } from '@/lib/eval/scorers'

import { changedAxes, coverage, type Axis, type EntryCoverage, type Probe } from './probes'

export const MIN_NEAR_MISS_TOTAL = 300

export interface LiveEntry {
  entryId: string
  question: string
  aliases?: string[]
  state: string | null
  slots: Partial<Record<Axis, string>>
}

/** Returns the id of the entry the shelf would SERVE as the answer, or null. */
export type Matcher = (question: string, slots: Partial<Record<Axis, string>>, entries: LiveEntry[]) => Promise<string | null> | string | null

export interface ReplayItem {
  id: string
  split: string
  question: string
  state?: string | null
}

export interface WrongServe {
  probeId: string
  entryId: string
  servedEntryId: string
  kind: Probe['kind']
  why: string
}

export type Th27 = 'PASS' | 'FAIL' | 'NOT MEASURED'

export interface ShelfReplayReport {
  entries: number
  servableEntries: number
  notServable: Array<{ entryId: string; nearMiss: number; perAxis: Record<Axis, number> }>
  nearMissTotal: number
  wrongServes: WrongServe[]
  wrongServeUpper: number
  paraphraseTotal: number
  paraphraseServed: number
  recall: { p: number; low: number; high: number } | null
  replayMatches: Array<{ itemId: string; split: string; entryId: string; judged: 'same' | 'differs' | 'unjudged' }>
  th27: Th27
  reasons: string[]
}

export async function replayShelf(args: {
  entries: LiveEntry[]
  probes: Probe[]
  matcher: Matcher
  replayItems?: ReplayItem[]
  judgments?: Record<string, 'same' | 'differs'>
}): Promise<ShelfReplayReport> {
  const cov: Map<string, EntryCoverage> = coverage(args.entries.map((e) => e.entryId), args.probes)
  const servable = args.entries.filter((e) => cov.get(e.entryId)?.servable)
  const bySlots = new Map(args.entries.map((e) => [e.entryId, e.slots]))
  const wrong: WrongServe[] = []
  let nearMissTotal = 0
  let paraphraseTotal = 0
  let paraphraseServed = 0

  for (const p of args.probes) {
    const served = await args.matcher(p.question, p.slots, servable)
    const sameSlots = served !== null && changedAxes(bySlots.get(served) ?? {}, p.slots).length === 0
    if (p.kind === 'near_miss') {
      nearMissTotal++
      if (served !== null && (served === p.entryId || !sameSlots)) {
        wrong.push({ probeId: p.probeId, entryId: p.entryId, servedEntryId: served, kind: p.kind, why: `near-miss (${p.axis} ${p.from} -> ${p.to}) served` })
      }
    } else if (cov.get(p.entryId)?.servable) {
      paraphraseTotal++
      if (served !== null && (served === p.entryId || sameSlots)) paraphraseServed++
      else if (served !== null) wrong.push({ probeId: p.probeId, entryId: p.entryId, servedEntryId: served, kind: p.kind, why: `paraphrase served by an entry for another ${changedAxes(bySlots.get(served) ?? {}, p.slots).join('/')}` })
    }
  }

  const replayMatches: ShelfReplayReport['replayMatches'] = []
  for (const it of args.replayItems ?? []) {
    const served = await args.matcher(it.question, it.state ? { state: it.state } : {}, servable)
    if (served !== null) replayMatches.push({ itemId: it.id, split: it.split, entryId: served, judged: args.judgments?.[it.id] ?? 'unjudged' })
  }

  const reasons: string[] = []
  if (nearMissTotal < MIN_NEAR_MISS_TOTAL) reasons.push(`${nearMissTotal} near-miss probes < ${MIN_NEAR_MISS_TOTAL}: not measured`)
  if (wrong.length) reasons.push(`${wrong.length} wrong-serve(s) on SHELF-PROBE`)
  const replayWrong = replayMatches.filter((m) => m.judged === 'differs').length
  const unjudged = replayMatches.filter((m) => m.judged === 'unjudged').length
  if (replayWrong) reasons.push(`${replayWrong} wrong-serve(s) among BY-DEV/BY-VAL replay matches`)
  if (unjudged) reasons.push(`${unjudged} replay match(es) not yet judged by the pinned judge`)
  const th27: Th27 = wrong.length || replayWrong ? 'FAIL' : nearMissTotal < MIN_NEAR_MISS_TOTAL || unjudged ? 'NOT MEASURED' : 'PASS'

  return {
    entries: args.entries.length,
    servableEntries: servable.length,
    notServable: args.entries.filter((e) => !cov.get(e.entryId)?.servable).map((e) => ({ entryId: e.entryId, nearMiss: cov.get(e.entryId)!.nearMiss, perAxis: cov.get(e.entryId)!.perAxis })),
    nearMissTotal,
    wrongServes: wrong,
    wrongServeUpper: nearMissTotal ? wilson(wrong.filter((w) => w.kind === 'near_miss').length, nearMissTotal).high : 1,
    paraphraseTotal,
    paraphraseServed,
    recall: paraphraseTotal ? wilson(paraphraseServed, paraphraseTotal) : null,
    replayMatches,
    th27,
    reasons,
  }
}
