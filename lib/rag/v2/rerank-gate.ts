/**
 * Reranker gate (plan S1.04, ST1.04.03; architecture K16; WeKnora pattern).
 *
 * A model decides relevance, not hand rules. bge-reranker-v2-m3 (rag-core
 * /v1/rerank, or TEI / infinity once ST1.04.01 picks one) scores (question,
 * unit) pairs; the input is the bare text or title + heading + text
 * (RAG_RERANK_INPUT, E3 arm b or c). Threshold policy (RAG_RERANK_POLICY):
 *   weknora      keep score >= T; none: relax to relaxFactor x T; none:
 *                keep the best if >= floor; else nothing.
 *   per-language T per query language (RAG_RERANK_LANG_THRESHOLDS JSON,
 *                en / hi / hi-Latn), else T; same relax and floor.
 * Then MMR (lambda 0.7) over the kept units picks the final k, so a near-
 * duplicate the grouping missed does not take two slots.
 *
 * Degradation: a timeout (RAG_RERANK_TIMEOUT_MS, default 3 s), an error or
 * an open circuit breaker (5 failures in 60 s opens it; one probe after 60
 * s) returns the fused order with degraded=true. Never an exception.
 */
import { queryLanguage } from '../language-tiers'
import type { V2Settings } from './settings'
import type { RetrievedUnit, TraceEvent } from './types'

export interface RerankClient {
  /** Scores in passage order; null for a passage the service did not score. */
  rerank(query: string, passages: string[], timeoutMs: number): Promise<Array<number | null>>
}

/** Opens after `failures` failures within `windowMs`; lets one probe through after `openMs`. */
export class RerankBreaker {
  private failuresAt: number[] = []
  private openedAt: number | null = null
  private probing = false

  constructor(private readonly opts: { failures: number; windowMs: number; openMs: number; now?: () => number }) {}

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  get state(): 'closed' | 'open' | 'half_open' {
    if (this.openedAt === null) return 'closed'
    return this.now() - this.openedAt >= this.opts.openMs ? 'half_open' : 'open'
  }

  allow(): boolean {
    const s = this.state
    if (s === 'closed') return true
    if (s === 'open' || this.probing) return false
    this.probing = true
    return true
  }

  success(): void {
    this.failuresAt = []
    this.openedAt = null
    this.probing = false
  }

  failure(): void {
    const t = this.now()
    if (this.probing) {
      this.probing = false
      this.openedAt = t
      return
    }
    this.failuresAt = [...this.failuresAt.filter((x) => t - x < this.opts.windowMs), t]
    if (this.failuresAt.length >= this.opts.failures) this.openedAt = t
  }
}

/** E3 arm (b) bare text, or (c) title + heading + text (title from the registry or file name; heading = clause path or first heading line). */
export function rerankInput(u: Pick<RetrievedUnit, 'payload'>, form: 'bare' | 'titled'): string {
  const p = u.payload
  if (form === 'bare') return p.text
  const title = p.fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ')
  const firstLine = p.text.split('\n').find((l) => l.trim())?.trim() ?? ''
  const heading = p.clausePath || (/^(?:\d+(?:\.\d+)*|[A-Z][A-Z\s]{3,})\b/.test(firstLine) ? firstLine.slice(0, 120) : '')
  return [title, heading].filter(Boolean).join(' | ') + '\n' + p.text
}

export interface PolicyResult {
  keep: number[]
  threshold: number
  effective: number | null
  relaxed: 'none' | 'relaxed' | 'best-above-floor' | 'empty'
}

/** Which scored indexes pass (in score order). */
export function thresholdPolicy(scores: Array<number | null>, s: V2Settings['rerank'], lang: string): PolicyResult {
  const t = s.policy === 'per-language' ? (s.langThresholds[lang] ?? s.threshold) : s.threshold
  const order = scores.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => typeof x.v === 'number').sort((a, b) => b.v - a.v || a.i - b.i)
  const at = (min: number) => order.filter((x) => x.v >= min).map((x) => x.i)
  let keep = at(t)
  if (keep.length) return { keep, threshold: t, effective: t, relaxed: 'none' }
  const relaxed = t * s.relaxFactor
  keep = at(relaxed)
  if (keep.length) return { keep, threshold: t, effective: relaxed, relaxed: 'relaxed' }
  if (order[0] && order[0].v >= s.floor) return { keep: [order[0].i], threshold: t, effective: s.floor, relaxed: 'best-above-floor' }
  return { keep: [], threshold: t, effective: null, relaxed: 'empty' }
}

const wordSet = (t: string) => new Set(t.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

/** Maximal marginal relevance: picks `k` of `items` (relevance in 0..1), lambda x relevance - (1 - lambda) x max similarity to picked. */
export function mmr<T>(items: T[], relevance: number[], text: (x: T) => string, lambda: number, k: number): T[] {
  const sets = items.map((x) => wordSet(text(x)))
  const picked: number[] = []
  const left = new Set(items.map((_, i) => i))
  while (picked.length < k && left.size) {
    let best = -1, bestScore = -Infinity
    for (const i of left) {
      const sim = picked.length ? Math.max(...picked.map((j) => jaccard(sets[i]!, sets[j]!))) : 0
      const score = lambda * relevance[i]! - (1 - lambda) * sim
      if (score > bestScore) { best = i; bestScore = score }
    }
    picked.push(best)
    left.delete(best)
  }
  return picked.map((i) => items[i]!)
}

export interface GateResult {
  units: RetrievedUnit[]
  reranked: boolean
  degraded: boolean
  reason?: string
  policy?: PolicyResult
  event: TraceEvent
}

/**
 * The final score of a kept unit from its reranker score (RAG_RERANK_PRIORS):
 * registry priors and the matcher boost. Without one the final score is the
 * reranker's.
 */
export type GateAdjust = (u: RetrievedUnit, rerankScore: number) => number

/** The gate. `units` are grouped and in fused order; returns at most `k`. */
export async function rerankGate(
  query: string, units: RetrievedUnit[], k: number, s: V2Settings['rerank'], client: RerankClient, breaker: RerankBreaker,
  adjust?: GateAdjust,
): Promise<GateResult> {
  const pairs = units.slice(0, s.maxPairs)
  const fused = (reason: string): GateResult => ({
    units: units.slice(0, k), reranked: false, degraded: true, reason,
    event: { stage: 'rerank', data: { degraded: true, reason, pairs: pairs.length } },
  })
  if (!pairs.length) return { units: [], reranked: false, degraded: false, event: { stage: 'rerank', data: { pairs: 0 } } }
  if (!breaker.allow()) return fused('breaker open')
  let scores: Array<number | null>
  try {
    scores = await withTimeout(client.rerank(query, pairs.map((u) => rerankInput(u, s.input)), s.timeoutMs), s.timeoutMs)
    if (scores.length !== pairs.length) throw new Error('reranker returned a different number of scores')
    breaker.success()
  } catch (e) {
    breaker.failure()
    return fused(e instanceof Error ? e.message.slice(0, 120) : 'rerank failed')
  }
  const lang = queryLanguage(query)
  const policy = thresholdPolicy(scores, s, lang === 'hinglish' ? 'hi-Latn' : lang)
  // The threshold reads the raw score (relevance); the order reads the final score (relevance x priors).
  const kept = policy.keep
    .map((i) => ({ ...pairs[i]!, scores: { ...pairs[i]!.scores, rerank: scores[i]!, final: adjust ? adjust(pairs[i]!, scores[i]!) : scores[i]! } }))
    .sort((a, b) => b.scores.final - a.scores.final)
  const chosen = mmr(kept, kept.map((u) => u.scores.final), (u) => u.payload.text, s.mmrLambda, k)
  return {
    units: chosen, reranked: true, degraded: false, policy,
    event: {
      stage: 'rerank',
      data: { pairs: pairs.length, threshold: policy.threshold, effective: policy.effective, relaxed: policy.relaxed, kept: kept.length, final: chosen.length, lang, top: chosen.slice(0, 10).map((u) => [u.pointId, u.scores.rerank]) },
    },
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const t = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`reranker timed out after ${ms} ms`)), ms) })
  return Promise.race([p, t]).finally(() => clearTimeout(timer))
}
