/**
 * Retrieval v2 flags and parameters (plan P1: S1.03-S1.06; architecture 2.4).
 *
 * Every flag defaults OFF, so merging changes nothing in production
 * (C-02). Every number an experiment chooses (E2 fusion, E3 pool, policy
 * and thresholds, E7 prompt, BY-DEV tuned weights) is a setting here, read
 * through runtimeFlag() (config/flags.json, env, kill-switch override) and
 * overridable per call (`overrides`), so the eval runner can sweep settings
 * without code changes and config_hash records the values that run. Defaults are the plan's
 * stated defaults; where the plan leaves a value to an experiment the default
 * is marked "placeholder until E<n>".
 */
import type { FlagValue } from '../../config/flags'
import { runtimeFlag, runtimeSwitch } from '../../config/overrides'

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

/**
 * B1 quality switches (S1.08) are read through runtimeSwitch(): the kill-switch
 * (ST0.02.06) reaches them (override > env > config/flags.json default) and
 * the value is read by the one flag grammar. RAG_ABSENCE_REWRITE is an answer
 * switch on the v2 path, so it is a quality flag too.
 */
export const B1_QUALITY_FLAGS = ['RAG_RETRIEVAL_V2', 'RAG_RERANK_GATE', 'RAG_CONTEXT_V2', 'RAG_ABSENCE_REWRITE'] as const

/** A flag value as text for the parsers below (null = unset). */
function text(v: FlagValue): string | undefined {
  return v === null ? undefined : String(v)
}
function num(v: FlagValue, dflt: number, min = -Infinity, max = Infinity): number {
  const t = text(v)?.trim()
  const n = Number(t)
  return t && Number.isFinite(n) && n >= min && n <= max ? n : dflt
}
function oneOf<T extends string>(v: FlagValue, allowed: readonly T[], dflt: T): T {
  const t = text(v)?.trim() as T | undefined
  return t && allowed.includes(t) ? t : dflt
}
function jsonNumbers(v: FlagValue): Record<string, number> {
  const t = text(v)
  if (!t?.trim()) return {}
  try {
    const parsed = JSON.parse(t) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, x]) => typeof x === 'number' && Number.isFinite(x))) as Record<string, number>
  } catch {
    console.warn('[rag-v2] a JSON setting is not valid JSON; defaults used')
    return {}
  }
}

/**
 * Every setting (switches, the S1.01 tuned values, the E7 prompt variant) is
 * read through runtimeFlag(): its value comes from config/flags.json (so it is
 * part of config_hash) unless env or a kill-switch override sets it.
 */
export function v2Settings(env: Env = process.env, overrides: DeepPartial<V2Settings> = {}): V2Settings {
  const pool = num(runtimeFlag('RAG_POOL', env), 150, 10, 500)
  const boosts = jsonNumbers(runtimeFlag('RAG_SOFT_BOOSTS', env))
  const neighbours = runtimeFlag('RAG_CONTEXT_NEIGHBOURS', env)
  const base: V2Settings = {
    retrievalV2: runtimeSwitch('RAG_RETRIEVAL_V2', env),
    rerankGate: runtimeSwitch('RAG_RERANK_GATE', env),
    contextV2: runtimeSwitch('RAG_CONTEXT_V2', env),
    absenceRewrite: runtimeSwitch('RAG_ABSENCE_REWRITE', env),
    collection: text(runtimeFlag('RAG_V2_BYLAWS_COLLECTION', env))?.trim() || env.QDRANT_BYLAWS_COLLECTION?.trim() || null,
    denseVector: text(runtimeFlag('RAG_V2_DENSE_VECTOR', env))?.trim() ?? '',
    sparseVector: text(runtimeFlag('RAG_V2_SPARSE_VECTOR', env))?.trim() || 'bm25',
    pool,
    fusion: oneOf(runtimeFlag('RAG_FUSION', env), ['rrf', 'dbsf'] as const, 'rrf'),
    fusionSide: oneOf(runtimeFlag('RAG_FUSION_SIDE', env), ['client', 'server'] as const, 'client'),
    rrfK: num(runtimeFlag('RAG_RRF_K', env), 60, 1),
    unscopedWeight: num(runtimeFlag('RAG_UNSCOPED_WEIGHT', env), 0.5, 0, 1),
    unverifiedOtherStatePenalty: num(runtimeFlag('RAG_UNVERIFIED_OTHER_STATE_PENALTY', env), 0.5, 0, 1),
    olderEditionPenalty: num(runtimeFlag('RAG_OLDER_EDITION_PENALTY', env), 0.5, 0, 1),
    softBoosts: { state: boosts.state ?? 0, city: boosts.city ?? 0, docType: boosts.docType ?? 0, status: boosts.status ?? 0, recency: boosts.recency ?? 0 },
    matchBoost: num(runtimeFlag('RAG_MATCH_BOOST', env), 0, 0, 10),
    rerank: {
      timeoutMs: num(runtimeFlag('RAG_RERANK_TIMEOUT_MS', env), 3000, 100, 60_000),
      input: oneOf(runtimeFlag('RAG_RERANK_INPUT', env), ['bare', 'titled'] as const, 'titled'),
      policy: oneOf(runtimeFlag('RAG_RERANK_POLICY', env), ['weknora', 'per-language'] as const, 'weknora'),
      threshold: num(runtimeFlag('RAG_RERANK_THRESHOLD', env), 0.3, 0, 1),
      relaxFactor: num(runtimeFlag('RAG_RERANK_RELAX', env), 0.7, 0, 1),
      floor: num(runtimeFlag('RAG_RERANK_FLOOR', env), 0.15, 0, 1),
      langThresholds: jsonNumbers(runtimeFlag('RAG_RERANK_LANG_THRESHOLDS', env)),
      mmrLambda: num(runtimeFlag('RAG_MMR_LAMBDA', env), 0.7, 0, 1),
      maxPairs: num(runtimeFlag('RAG_RERANK_MAX_PAIRS', env), pool, 1, 500),
      breakerFailures: 5,
      breakerWindowMs: 60_000,
      breakerOpenMs: 60_000,
    },
    context: {
      windowTokens: num(runtimeFlag('RAG_CONTEXT_WINDOW_TOKENS', env), 32_768, 2048),
      outputReserveTokens: num(runtimeFlag('RAG_ANSWER_MAX_OUTPUT_TOKENS', env), 4000, 256),
      historyReserveTokens: num(runtimeFlag('RAG_CONTEXT_HISTORY_RESERVE_TOKENS', env), 2500, 0),
      minUnits: 3,
      maxUnits: num(runtimeFlag('RAG_CONTEXT_MAX_UNITS', env), 30, 3, 200),
      // Unset = on (neighbour expansion is the plan default); a set value is read by the one grammar.
      expandNeighbours: neighbours === null || runtimeSwitch('RAG_CONTEXT_NEIGHBOURS', env),
      promptVariant: oneOf(runtimeFlag('RAG_PROMPT_VARIANT', env), ['current', 'short'] as const, 'current'),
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
  return runtimeSwitch('RAG_RETRIEVAL_V2', env)
}

/** Context v2 applies only on the v2 retrieval path. */
export function contextV2Enabled(env: Env = process.env): boolean {
  return runtimeSwitch('RAG_RETRIEVAL_V2', env) && runtimeSwitch('RAG_CONTEXT_V2', env)
}

export function absenceRewriteEnabled(env: Env = process.env): boolean {
  return runtimeSwitch('RAG_RETRIEVAL_V2', env) && runtimeSwitch('RAG_ABSENCE_REWRITE', env)
}
