/**
 * Retrieval v2 shapes: interface I-01 of the target architecture
 * (03 section 2.3): retrieve(query, {hardScope, softBoosts,
 * conversationState}, opts) -> {units, degraded, traceId}.
 */

/** What a point carries: the ingest fields, the registry fields, and the build's derived fields. */
export interface UnitPayload {
  organizationId: string
  server: string
  path: string
  fileName: string
  chunkIndex: number
  text: string
  docId?: string | null
  familyId?: string | null
  status?: string | null
  effectiveFrom?: string | null
  year?: number | null
  dateSource?: string | null
  superseded?: boolean | null
  supersededByName?: string | null
  amendedByNames?: string[] | null
  latestInFamily?: boolean | null
  copyOf?: string | null
  jurisdictionState?: string | null
  jurisdictionStateVerified?: boolean | null
  jurisdictionCity?: string | null
  docType?: string | null
  registryReview?: string | null
  textHash?: string | null
  copyCluster?: string | null
  lang?: string | null
  script?: string | null
  page?: number | null
  clausePath?: string | null
}

/** One candidate as a channel returned it. */
export interface Candidate {
  pointId: string
  payload: UnitPayload
  dense?: number
  sparse?: number
  /** Score of a server-side fused request (RAG_FUSION_SIDE=server). */
  fused?: number
}

export interface UnitScores {
  dense?: number
  sparse?: number
  /** Fused score of the scoped pass (after soft boosts) and the unscoped pass. */
  fused: number
  rerank?: number | null
  /** Matcher feature boost added after the reranker (weight RAG_MATCH_BOOST). */
  match?: number
  /** The score the final order uses. */
  final: number
}

/** A retrieval unit: one text, possibly held by several documents (copies). */
export interface RetrievedUnit {
  pointId: string
  /** The representative copy (ST1.03.02 rule). */
  payload: UnitPayload
  textHash: string
  docIds: string[]
  states: string[]
  /** Every copy's payload, the representative first. */
  members: UnitPayload[]
  /** Which passes found it. */
  passes: Array<'scoped' | 'unscoped'>
  scores: UnitScores
  /** Rank after fusion (1 = best), before rerank. */
  fusedRank: number
}

export interface TraceEvent {
  stage: 'scope' | 'filter' | 'search' | 'fusion' | 'group' | 'rerank' | 'version' | 'context' | 'degraded'
  data: Record<string, unknown>
}

export interface Coverage {
  /** True when the final units are judged to cover the question (replaces v1 allMatched). */
  covered: boolean
  source: 'rerank' | 'matcher' | 'unconstrained'
  maxRerank: number | null
  aboveThreshold: number
}

export interface RetrieveV2Result {
  units: RetrievedUnit[]
  degraded: boolean
  degradedReasons: string[]
  /** The concrete collection this request used (resolved once at its start). */
  collection: string
  coverage: Coverage
  events: TraceEvent[]
  ms: Record<string, number>
}
