/**
 * Retrieval v2 (plan S1.03; interface I-01; components K14, K15, K16).
 *
 * Wide, fused, grouped, softly scoped retrieval with no drop rules:
 *   1. resolve the collection or alias ONCE (a swap mid-request cannot mix
 *      indexes; a missing one fails closed);
 *   2. query variants (lib/rag/hybrid.ts buildVariants: original, Devanagari
 *      candidates, glossary, restatements), dense + BM25 per variant;
 *   3. scoped pass (prefers the target state's documents) and unscoped pass
 *      (hard filters only), each fused over its channel lists (RRF k=60 or
 *      DBSF; client side, or Qdrant Query API prefetch when RAG_FUSION_SIDE
 *      =server), pool RAG_POOL per list, NO score threshold;
 *   4. soft multipliers on the scoped list, then the two passes fused (the
 *      unscoped at RAG_UNSCOPED_WEIGHT);
 *   5. grouped by text hash (copies count once), older editions penalised
 *      unless the question asks for history;
 *   6. reranker gate when RAG_RERANK_GATE is on, else fused order; matcher
 *      features as a boost (weight 0 by default); history slots reserved;
 *   7. coverage signal (replaces v1 allMatched, drives the unchanged caution line).
 * Degrades visibly: sparse channel down -> dense only, reranker down ->
 * fused order, both flagged in `degradedReasons`. Search unavailable throws.
 */
import { buildVariants, rerankQuery, type QueryVariant } from '../hybrid'
import { isConstrained } from '../query-match'
import { matchBoost, matchFeatures, questionConstraints } from './boost-features'
import { channelRequests, fuse, hybridQueryRequest, rrf, type QdrantFilter, type RankedList, type SparseVector } from './fusion'
import { groupCandidates, type Scored } from './group'
import { rerankGate, type GateAdjust, type RerankBreaker, type RerankClient } from './rerank-gate'
import { buildScopePolicy, isInForceDocType, softMultiplier, type Area, type ScopePolicy } from './scope-policy'
import { v2Settings, type DeepPartial, type V2Settings } from './settings'
import type { Candidate, Coverage, RetrievedUnit, RetrieveV2Result, TraceEvent } from './types'
import { asksForHistoryV2, editionMultiplier, reserveEditionSlots } from './versions-v2'

export interface V2Deps {
  /** The concrete collection for a configured collection or alias name; throws when neither exists. */
  resolveCollection(name: string): Promise<string>
  embed(texts: string[]): Promise<number[][]>
  /** BM25 query vectors (rag-core); may throw: the search then runs dense only, degraded. */
  sparse(texts: string[]): Promise<SparseVector[]>
  xlit(text: string, k: number): Promise<string[]>
  /** One Query API batch: each request's points with payload and score. */
  queryBatch(collection: string, requests: Array<Record<string, unknown>>): Promise<Candidate[][]>
  rerank: RerankClient
  breaker: RerankBreaker
}

export interface RetrieveV2Options {
  organizationId: string
  question: string
  /** Units to return (the caller's limit; context v2 may ask for more). */
  limit: number
  /** The state the user chose (dropdown, or a state given in an earlier chat turn). */
  state?: string
  area?: Area
  settings?: DeepPartial<V2Settings>
}

interface PassResult {
  list: Array<{ candidate: Candidate; fused: number }>
  degraded: string[]
}

/** One pass: dense + sparse lists for every variant, fused. */
async function runPass(
  deps: V2Deps, collection: string, filter: QdrantFilter, dense: number[][], sparse: SparseVector[] | null, s: V2Settings,
): Promise<PassResult> {
  const degraded: string[] = []
  const reqOpts = (i: number, withSparse: boolean) => ({
    dense: dense[i]!, sparse: withSparse && sparse ? sparse[i]! : null, filter, pool: s.pool, denseVector: s.denseVector, sparseVector: s.sparseVector,
  })
  const build = (withSparse: boolean) => s.fusionSide === 'server'
    ? dense.map((_, i) => hybridQueryRequest({ ...reqOpts(i, withSparse), fusion: s.fusion }))
    : dense.flatMap((_, i) => channelRequests(reqOpts(i, withSparse)))
  let results: Candidate[][]
  try {
    results = await deps.queryBatch(collection, build(!!sparse))
  } catch (e) {
    if (!sparse) throw e
    // The sparse channel (or the server-side fusion) failed: dense only, flagged.
    degraded.push(`sparse search failed: ${(e as Error).message.slice(0, 100)}`)
    results = await deps.queryBatch(collection, build(false))
  }
  const byId = new Map<string, Candidate>()
  for (const list of results) for (const c of list) {
    const had = byId.get(c.pointId)
    byId.set(c.pointId, had ? { ...had, ...(c.dense !== undefined ? { dense: had.dense ?? c.dense } : {}), ...(c.sparse !== undefined ? { sparse: had.sparse ?? c.sparse } : {}) } : c)
  }
  const lists: RankedList[] = results.map((l) => ({ ids: l.map((c) => c.pointId), scores: l.map((c) => c.dense ?? c.sparse ?? c.fused ?? 0) }))
  const fused = s.fusionSide === 'server' && results.length === 1
    ? lists[0]!.ids.map((id, i) => ({ id, score: lists[0]!.scores![i]!, lists: 1 }))
    : fuse(s.fusion, lists, s.rrfK)
  return { list: fused.map((f) => ({ candidate: byId.get(f.id)!, fused: f.score })), degraded }
}

function yearRange(list: Array<{ candidate: Candidate }>): { min: number; max: number } | null {
  const ys = list.map((x) => x.candidate.payload.year).filter((y): y is number => typeof y === 'number')
  return ys.length ? { min: Math.min(...ys), max: Math.max(...ys) } : null
}

/** Soft multipliers re-order the scoped list (never the unscoped one). */
function boosted(pass: PassResult, policy: ScopePolicy, s: V2Settings): Array<{ candidate: Candidate; fused: number }> {
  const years = yearRange(pass.list)
  return pass.list
    .map((x) => ({ ...x, fused: x.fused * softMultiplier(x.candidate.payload, policy, s.softBoosts, s.unverifiedOtherStatePenalty, years) }))
    .sort((a, b) => b.fused - a.fused)
}

export async function retrieveV2(opts: RetrieveV2Options, deps: V2Deps): Promise<RetrieveV2Result> {
  const s = v2Settings(process.env, opts.settings ?? {})
  const events: TraceEvent[] = []
  const ms: Record<string, number> = {}
  const t0 = Date.now()
  if (!s.collection) throw new Error('no bylaws collection configured (QDRANT_BYLAWS_COLLECTION)')
  const collection = await deps.resolveCollection(s.collection)

  const variants: QueryVariant[] = process.env.RAG_V2_VARIANTS?.trim() === '0'
    ? [{ kind: 'original', text: opts.question }]
    : await buildVariants(opts.question, { xlit: (t, k) => deps.xlit(t, k) })
  const texts = variants.map((v) => v.text)
  const degradedReasons: string[] = []
  const [dense, sparse] = await Promise.all([
    deps.embed(texts),
    deps.sparse(texts).catch((e: Error) => {
      degradedReasons.push(`sparse encoder unavailable: ${e.message.slice(0, 100)}`)
      return null
    }),
  ])
  ms.encode = Date.now() - t0

  const policy = buildScopePolicy({ organizationId: opts.organizationId, chosenState: opts.state, area: opts.area, question: opts.question })
  events.push({ stage: 'scope', data: { exclusion: policy.exclusion, target: policy.target, namedStates: policy.namedStates, scopedPass: !!policy.scoped } })
  const t1 = Date.now()
  const [scoped, unscoped] = await Promise.all([
    policy.scoped ? runPass(deps, collection, policy.scoped, dense, sparse, s) : Promise.resolve(null),
    runPass(deps, collection, policy.hard, dense, sparse, s),
  ])
  ms.search = Date.now() - t1
  for (const r of [scoped, unscoped]) if (r) degradedReasons.push(...r.degraded)

  // Scoped (boosted) at weight 1 and unscoped at RAG_UNSCOPED_WEIGHT; without a scoped pass the unscoped list is the list.
  const scopedList = scoped ? boosted(scoped, policy, s) : null
  const lists: RankedList[] = scopedList
    ? [{ ids: scopedList.map((x) => x.candidate.pointId), weight: 1 }, { ids: unscoped.list.map((x) => x.candidate.pointId), weight: s.unscopedWeight }]
    : [{ ids: unscoped.list.map((x) => x.candidate.pointId), weight: 1 }]
  const all = new Map<string, Candidate>()
  for (const x of [...(scopedList ?? []), ...unscoped.list]) if (!all.has(x.candidate.pointId)) all.set(x.candidate.pointId, x.candidate)
  const inScoped = new Set(scopedList?.map((x) => x.candidate.pointId) ?? [])
  const inUnscoped = new Set(unscoped.list.map((x) => x.candidate.pointId))
  const fusedOrder: Scored[] = rrf(lists, s.rrfK).map((f) => ({
    candidate: all.get(f.id)!,
    fused: f.score,
    passes: [...(inScoped.has(f.id) ? ['scoped' as const] : []), ...(inUnscoped.has(f.id) ? ['unscoped' as const] : [])],
  }))
  events.push({ stage: 'fusion', data: { fusion: s.fusion, side: s.fusionSide, pool: s.pool, variants: variants.map((v) => v.kind), scoped: scopedList?.length ?? 0, unscoped: unscoped.list.length, fused: fusedOrder.length } })

  // Copies count once; older editions penalised unless history is asked.
  const history = asksForHistoryV2(opts.question)
  const grouped = groupCandidates(fusedOrder, { chosenState: opts.state, namedStates: policy.namedStates })
    .map((u) => ({ ...u, scores: { ...u.scores, final: u.scores.fused * editionMultiplier(u.payload, history, s.olderEditionPenalty) } }))
    .sort((a, b) => b.scores.final - a.scores.final)
    .map((u, i) => ({ ...u, fusedRank: i + 1 }))
  events.push({ stage: 'group', data: { candidates: fusedOrder.length, units: grouped.length, history } })

  // Gate (or fused order), then the matcher boost.
  const t2 = Date.now()
  const k = Math.max(1, opts.limit)
  const constraints = questionConstraints(opts.question)
  let ranked: RetrievedUnit[]
  let reranked = false
  if (s.rerankGate) {
    const adjust = s.rerank.priors ? gatePriors(s, history, constraints) : undefined
    const gate = await rerankGate(rerankQuery(opts.question, variants), grouped, history ? k + 2 : k, s.rerank, deps.rerank, deps.breaker, adjust)
    events.push(gate.event)
    if (gate.degraded) degradedReasons.push(`reranker: ${gate.reason}`)
    ranked = gate.units
    reranked = gate.reranked
  } else {
    ranked = grouped
  }
  ms.rerank = Date.now() - t2
  // With RAG_RERANK_PRIORS the boost is already in the gate's order (before the cut).
  if (s.matchBoost > 0 && isConstrained(constraints) && !(reranked && s.rerank.priors)) {
    ranked = ranked
      .map((u) => {
        const m = matchBoost(matchFeatures(u.payload.text, constraints), s.matchBoost)
        return { ...u, scores: { ...u.scores, match: m, final: u.scores.final + m } }
      })
      .sort((a, b) => b.scores.final - a.scores.final)
  }
  // History: the reserved current and older units may come from below the gate's cut.
  const pool = reranked ? [...ranked, ...grouped.filter((g) => !ranked.some((r) => r.pointId === g.pointId))] : ranked
  const units = history ? reserveEditionSlots(pool, k) : ranked.slice(0, k)
  const coverage = coverageOf(units, reranked, s, constraints)
  if (degradedReasons.length) events.push({ stage: 'degraded', data: { reasons: degradedReasons } })
  ms.total = Date.now() - t0
  return { units, degraded: degradedReasons.length > 0, degradedReasons, collection, coverage, events, ms }
}

/**
 * RAG_RERANK_PRIORS (T1, 16 Dec): the gate ranks by the reranker's score times
 * the priors the fused stage applies, so the reranker cannot undo them: an
 * older edition stays x RAG_OLDER_EDITION_PENALTY behind its current edition
 * (unless history is asked), a document in force gets x (1 + priorDocType)
 * over models and guides, and the matcher boost (RAG_MATCH_BOOST) is added
 * before the cut, where it can still bring a matching table row into the k.
 * Measured cause (T1 diagnosis): without it, Maharashtra's superseded UDCPR
 * edition and the BIS model took the slots of the current UDCPR rows.
 */
export function gatePriors(s: V2Settings, history: boolean, c: ReturnType<typeof questionConstraints>): GateAdjust {
  const constrained = s.matchBoost > 0 && isConstrained(c)
  return (u, score) => {
    const prior = editionMultiplier(u.payload, history, s.olderEditionPenalty) * (1 + (isInForceDocType(u.payload.docType) ? s.rerank.priorDocType : 0))
    return score * prior + (constrained ? matchBoost(matchFeatures(u.payload.text, c), s.matchBoost) : 0)
  }
}

/** Coverage (ST1.03.04): the reranker's max score against T, else the matcher's row match. */
export function coverageOf(units: RetrievedUnit[], reranked: boolean, s: V2Settings, c: ReturnType<typeof questionConstraints>): Coverage {
  if (reranked) {
    const scores = units.map((u) => u.scores.rerank).filter((x): x is number => typeof x === 'number')
    const max = scores.length ? Math.max(...scores) : null
    const above = scores.filter((x) => x >= s.rerank.threshold).length
    return { covered: above > 0, source: 'rerank', maxRerank: max, aboveThreshold: above }
  }
  if (!isConstrained(c)) return { covered: true, source: 'unconstrained', maxRerank: null, aboveThreshold: 0 }
  const rows = units.filter((u) => matchFeatures(u.payload.text, c).rowMatch > 0).length
  return { covered: rows > 0, source: 'matcher', maxRerank: null, aboveThreshold: rows }
}
