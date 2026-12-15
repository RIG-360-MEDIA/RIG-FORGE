/**
 * Weekly review sample and gold candidates (plan ST7.03.02, ST7.03.03; TH-21, gap G4).
 *
 * Weekly sample: ALL down-voted answers, plus a seeded random sample of up to
 * 20 non-eval query-log answers stratified by route (Bylaws tab / chat) and
 * language, plus up to 5 up-voted answers. Seed = ISO week, drawn by script,
 * never by hand; fewer than 20 real answers -> all of them (T7-B1). Signed eval
 * rows and the eval account are excluded from every sample (I-10).
 *
 * Gold candidates: rows marked `gold candidate` go to the S0.12 labelling
 * pipeline as the QUESTION only plus slot context, identity numbers masked
 * (lib/privacy/sensitive); NAS questions are flagged for D-08 handling.
 */
import { maskSensitive } from '@/lib/privacy/sensitive'

import { rng, seedOf } from '../shelf/probes'

export interface LogRow {
  id: string
  route: string
  question: string
  userId: string | null
  createdAt: string
  state?: string | null
  area?: string | null
  isEval?: boolean
}

export interface FeedbackRow {
  id: string
  queryLogId: string
  rating: string
  userId: string
}

export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export const languageOf = (q: string) => (/[ऀ-ॿ]/.test(q) ? 'hi' : 'en')
export const routeGroup = (route: string) => (/assistant|chat/i.test(route) ? 'chat' : 'bylaws-tab')

function seededShuffle<T>(xs: T[], seed: number): T[] {
  const r = rng(seed)
  return xs.map((x) => ({ x, k: r() })).sort((a, b) => a.k - b.k).map((o) => o.x)
}

/** Largest-remainder allocation of `cap` over strata, seeded within each stratum. */
export function stratifiedSample(rows: LogRow[], cap: number, seed: number): LogRow[] {
  if (rows.length <= cap) return [...rows]
  const groups = new Map<string, LogRow[]>()
  for (const r of rows) {
    const k = `${routeGroup(r.route)}|${languageOf(r.question)}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  const keys = [...groups.keys()].sort()
  const quota = keys.map((k) => ({ k, exact: (cap * groups.get(k)!.length) / rows.length }))
  const take = new Map(quota.map((q) => [q.k, Math.floor(q.exact)]))
  let left = cap - [...take.values()].reduce((a, b) => a + b, 0)
  for (const q of [...quota].sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.k.localeCompare(b.k))) {
    if (left <= 0) break
    take.set(q.k, take.get(q.k)! + 1)
    left--
  }
  return keys.flatMap((k) => seededShuffle(groups.get(k)!, seed ^ seedOf(k)).slice(0, take.get(k)))
}

export function weeklySample(args: { logs: LogRow[]; feedback: FeedbackRow[]; evalUserIds: string[]; week: string; cap?: number; upCap?: number }) {
  const evalIds = new Set(args.evalUserIds)
  const real = args.logs.filter((l) => !l.isEval && !(l.userId && evalIds.has(l.userId)))
  const realIds = new Set(real.map((l) => l.id))
  const fb = args.feedback.filter((f) => !evalIds.has(f.userId) && realIds.has(f.queryLogId))
  const down = [...new Set(fb.filter((f) => f.rating === 'down').map((f) => f.queryLogId))]
  const upIds = [...new Set(fb.filter((f) => f.rating === 'up').map((f) => f.queryLogId))].filter((id) => !down.includes(id))
  const seed = seedOf(args.week)
  const pool = real.filter((l) => !down.includes(l.id) && !upIds.includes(l.id))
  return {
    week: args.week,
    downVoted: real.filter((l) => down.includes(l.id)),
    sampled: stratifiedSample(pool, args.cap ?? 20, seed),
    upVoted: seededShuffle(real.filter((l) => upIds.includes(l.id)), seed + 1).slice(0, args.upCap ?? 5),
  }
}

export interface Candidate {
  candidateId: string
  question: string
  slots: { state: string | null; area: string | null }
  route: string
  language: string
  nas: boolean
  masked: Record<string, number>
  source: 'feedback-review'
}

export function toCandidate(log: LogRow): Candidate {
  if (log.isEval) throw new Error(`query log ${log.id} is an eval row: never a gold candidate`)
  const m = maskSensitive(log.question)
  return {
    candidateId: `real-${seedOf(log.id).toString(16)}`,
    question: m.text,
    slots: { state: log.state ?? null, area: log.area ?? null },
    route: routeGroup(log.route),
    language: languageOf(log.question),
    nas: /nas/i.test(log.route) && !/bylaws/i.test(log.route),
    masked: m.found,
    source: 'feedback-review',
  }
}
