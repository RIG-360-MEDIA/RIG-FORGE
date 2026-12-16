/**
 * Retrieval v2 flags and parameters (plan P1: S1.03-S1.06; architecture 2.4).
 *
 * Every flag defaults OFF, so merging changes nothing in production
 * (C-02). Every number an experiment chooses (E2 fusion, E3 pool, policy
 * and thresholds, E7 prompt, BY-DEV tuned weights) is a setting here, read
 * from the environment and overridable per call (`overrides`), so the eval
 * runner can sweep settings without code changes. Defaults are the plan's
 * stated defaults; where the plan leaves a value to an experiment the default
 * is marked "placeholder until E<n>".
 */

export type Fusion = 'rrf' | 'dbsf'
export type FusionSide = 'client' | 'server'
export type RerankInput = 'bare' | 'titled'
export type RerankPolicy = 'weknora' | 'per-language'
export type PromptVariant = 'current' | 'short'

export interface SoftBoostWeights {
  /** Unit's document tagged to the target state (chosen or inferred). */
  state: number
  /** Unit's document tagged to the city the question names. */
  city: number
  /** Document type in force (bylaws, regulations, G.O.s) over guides and models. */
  docType: number
  /** Status notified/amended over unknown/draft. */
  status: number
  /** Newer year within the candidate set. */
  recency: number
}

export interface V2Settings {
  /** RAG_RETRIEVAL_V2: bylaws retrieval goes through lib/rag/v2. */
  retrievalV2: boolean
  /** RAG_RERANK_GATE: the reranker decides the final order and cut. */
  rerankGate: boolean
  /** RAG_CONTEXT_V2: token-budgeted context, no character caps. */
  contextV2: boolean
  /** RAG_ABSENCE_REWRITE (with v2 only): absence claims in answers replaced (PR-C). Answer behaviour: its own switch. */
  absenceRewrite: boolean
  /** Collection or alias the v2 path reads (RAG_V2_BYLAWS_COLLECTION, else QDRANT_BYLAWS_COLLECTION). */
  collection: string | null
  denseVector: string
  sparseVector: string
  /** Candidates per channel (RAG_POOL, plan default 150, range 100-200; E3 sets it). */
  pool: number
  fusion: Fusion
  /** client: two lists fused here (per-channel scores kept); server: Qdrant Query API prefetch + fusion (A-05). */
  fusionSide: FusionSide
  rrfK: number
  /** RRF weight of the unscoped pass relative to the scoped pass's 1.0. */
  unscopedWeight: number
  /** Multiplier for documents whose UNVERIFIED tag names another state than the chosen one. */
  unverifiedOtherStatePenalty: number
  /** Multiplier for older editions unless the question asks for history (ST1.03.05). */
  olderEditionPenalty: number
  softBoosts: SoftBoostWeights
  /** Weight of the matcher features after the reranker (ST1.03.04; default 0 = pure reranker). */
  matchBoost: number
  rerank: {
    timeoutMs: number
    input: RerankInput
    policy: RerankPolicy
    /** WeKnora threshold T (sigmoid score). Placeholder until E3. */
    threshold: number
    relaxFactor: number
    floor: number
    /** Per-language thresholds for policy per-language (en, hi, hi-Latn). Placeholder until E3. */
    langThresholds: Record<string, number>
    mmrLambda: number
    /** At most this many units go to the reranker (default: the pool). */
    maxPairs: number
    /**
     * RAG_RERANK_PRIORS (T1, 16 Dec): the gate's final order is the reranker's
     * score times the registry priors the fused stage already applies (older
     * edition x RAG_OLDER_EDITION_PENALTY unless history is asked; documents in
     * force x (1 + priorDocType)), plus the matcher boost before the cut. The
     * threshold still reads the raw score. Off: the order is the raw score (as before).
     */
    priors: boolean
    /** RAG_RERANK_PRIOR_DOCTYPE: weight of the in-force document-type prior after the gate (0 = none). */
    priorDocType: number
    /**
     * RAG_RERANK_FALLBACK: what a request gets when the reranker cannot score
     * it (timeout, error, breaker open, GPU unavailable). fused = the fused
     * order (as before); v1 = the v1 retrieval (the B0 preset), because the
     * fused order alone measured below B0 (E2, T1).
     */
    fallback: 'fused' | 'v1'
    /** RAG_RERANK_REQUIRE_GPU: ask rag-core to refuse (503) instead of scoring on the CPU. */
    requireGpu: boolean
    breakerFailures: number
    breakerWindowMs: number
    breakerOpenMs: number
  }
  context: {
    /** The answer model's context window in tokens (RAG_CONTEXT_WINDOW_TOKENS). */
    windowTokens: number
    outputReserveTokens: number
    /** Tokens kept for the conversation history and chat template. */
    historyReserveTokens: number
    minUnits: number
    /** Units retrieval returns for the budget to choose from (context v2 only). */
    maxUnits: number
    expandNeighbours: boolean
    promptVariant: PromptVariant
  }
}

type Env = Record<string, string | undefined>

const on = (v: string | undefined) => v?.trim() === '1' || v?.trim() === 'true'
function num(v: string | undefined, dflt: number, min = -Infinity, max = Infinity): number {
  const n = Number(v?.trim())
  return v?.trim() && Number.isFinite(n) && n >= min && n <= max ? n : dflt
}
function oneOf<T extends string>(v: string | undefined, allowed: readonly T[], dflt: T): T {
  const t = v?.trim() as T | undefined
  return t && allowed.includes(t) ? t : dflt
}
function jsonNumbers(v: string | undefined): Record<string, number> {
  if (!v?.trim()) return {}
  try {
    const parsed = JSON.parse(v) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, x]) => typeof x === 'number' && Number.isFinite(x))) as Record<string, number>
  } catch {
    console.warn('[rag-v2] a JSON setting is not valid JSON; defaults used')
    return {}
  }
}

export function v2Settings(env: Env = process.env, overrides: DeepPartial<V2Settings> = {}): V2Settings {
  const pool = num(env.RAG_POOL, 150, 10, 500)
  const boosts = jsonNumbers(env.RAG_SOFT_BOOSTS)
  const base: V2Settings = {
    retrievalV2: on(env.RAG_RETRIEVAL_V2),
    rerankGate: on(env.RAG_RERANK_GATE),
    contextV2: on(env.RAG_CONTEXT_V2),
    absenceRewrite: on(env.RAG_ABSENCE_REWRITE),
    collection: env.RAG_V2_BYLAWS_COLLECTION?.trim() || env.QDRANT_BYLAWS_COLLECTION?.trim() || null,
    denseVector: env.RAG_V2_DENSE_VECTOR?.trim() ?? '',
    sparseVector: env.RAG_V2_SPARSE_VECTOR?.trim() || 'bm25',
    pool,
    fusion: oneOf(env.RAG_FUSION, ['rrf', 'dbsf'] as const, 'rrf'),
    fusionSide: oneOf(env.RAG_FUSION_SIDE, ['client', 'server'] as const, 'client'),
    rrfK: num(env.RAG_RRF_K, 60, 1),
    unscopedWeight: num(env.RAG_UNSCOPED_WEIGHT, 0.5, 0, 1),
    unverifiedOtherStatePenalty: num(env.RAG_UNVERIFIED_OTHER_STATE_PENALTY, 0.5, 0, 1),
    olderEditionPenalty: num(env.RAG_OLDER_EDITION_PENALTY, 0.5, 0, 1),
    softBoosts: { state: boosts.state ?? 0, city: boosts.city ?? 0, docType: boosts.docType ?? 0, status: boosts.status ?? 0, recency: boosts.recency ?? 0 },
    matchBoost: num(env.RAG_MATCH_BOOST, 0, 0, 10),
    rerank: {
      timeoutMs: num(env.RAG_RERANK_TIMEOUT_MS, 3000, 100, 60_000),
      input: oneOf(env.RAG_RERANK_INPUT, ['bare', 'titled'] as const, 'titled'),
      policy: oneOf(env.RAG_RERANK_POLICY, ['weknora', 'per-language'] as const, 'weknora'),
      threshold: num(env.RAG_RERANK_THRESHOLD, 0.3, 0, 1),
      relaxFactor: num(env.RAG_RERANK_RELAX, 0.7, 0, 1),
      floor: num(env.RAG_RERANK_FLOOR, 0.15, 0, 1),
      langThresholds: jsonNumbers(env.RAG_RERANK_LANG_THRESHOLDS),
      mmrLambda: num(env.RAG_MMR_LAMBDA, 0.7, 0, 1),
      maxPairs: num(env.RAG_RERANK_MAX_PAIRS, pool, 1, 500),
      priors: on(env.RAG_RERANK_PRIORS),
      priorDocType: num(env.RAG_RERANK_PRIOR_DOCTYPE, 0, 0, 5),
      fallback: oneOf(env.RAG_RERANK_FALLBACK, ['fused', 'v1'] as const, 'fused'),
      requireGpu: on(env.RAG_RERANK_REQUIRE_GPU),
      breakerFailures: 5,
      breakerWindowMs: 60_000,
      breakerOpenMs: 60_000,
    },
    context: {
      windowTokens: num(env.RAG_CONTEXT_WINDOW_TOKENS, 32_768, 2048),
      outputReserveTokens: num(env.RAG_ANSWER_MAX_OUTPUT_TOKENS, 4000, 256),
      historyReserveTokens: num(env.RAG_CONTEXT_HISTORY_RESERVE_TOKENS, 2500, 0),
      minUnits: 3,
      maxUnits: num(env.RAG_CONTEXT_MAX_UNITS, 30, 3, 200),
      expandNeighbours: env.RAG_CONTEXT_NEIGHBOURS?.trim() !== '0',
      promptVariant: oneOf(env.RAG_PROMPT_VARIANT, ['current', 'short'] as const, 'current'),
    },
  }
  return merge(base, overrides)
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] }

function merge<T>(base: T, over: DeepPartial<T>): T {
  const out = { ...base } as Record<string, unknown>
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    if (v === undefined) continue
    const b = (base as Record<string, unknown>)[k]
    out[k] = b && typeof b === 'object' && !Array.isArray(b) && v && typeof v === 'object' && !Array.isArray(v) ? merge(b, v as never) : v
  }
  return out as T
}

/** The one flag read for routing (ST1.03.06): bylaws retrieval through v2. */
export function retrievalV2Enabled(env: Env = process.env): boolean {
  return on(env.RAG_RETRIEVAL_V2)
}

/** Context v2 applies only on the v2 retrieval path. */
export function contextV2Enabled(env: Env = process.env): boolean {
  return on(env.RAG_RETRIEVAL_V2) && on(env.RAG_CONTEXT_V2)
}

export function absenceRewriteEnabled(env: Env = process.env): boolean {
  return on(env.RAG_RETRIEVAL_V2) && on(env.RAG_ABSENCE_REWRITE)
}
