/**
 * Scope policy for retrieval v2 (plan ST1.03.03; RT1-12, RT2-16, RT3-14;
 * architecture K14).
 *
 * HARD (Qdrant filters, on EVERY sub-query, the unscoped pass included):
 *   1. access: the organisation (and, where a caller passes one, the folder
 *      policy's path list). Never relaxed.
 *   2. only when the user CHOSE a state (dropdown or conversation slot) or
 *      the Central tab: exclusion of documents whose state tag is VERIFIED
 *      (jurisdictionStateVerified: a source span or a human review, see
 *      lib/registry/state-verification.ts) and names another state (for
 *      Central: any state). Unverified, folder-derived and empty tags, central
 *      documents and BIS model copies are never excluded. The registry's
 *      bulk "approved" status is never a condition.
 * SOFT:
 *   - a scoped pass that PREFERS the target state's documents (plus untagged
 *     and national ones) so they get their own pool slots;
 *   - multipliers on the scoped list (RAG_SOFT_BOOSTS, defaults 0): target
 *     state, city, doc type, status, recency; a penalty for an UNVERIFIED tag
 *     naming another state than the chosen one;
 *   - an unscoped pass with the hard filters only (no boosts, no penalty, no
 *     inferred-state preference) fused at weight RAG_UNSCOPED_WEIGHT; it
 *     rescues mis-tagged documents but can never re-admit a verified
 *     other-state document, because it carries the same exclusion.
 * v1's stateScope / centralScope / allStatesOnlyScope / registryStateScope /
 * inScope are not used on this path.
 */
import { placesIn } from '../place'
import type { QdrantFilter } from './fusion'
import type { SoftBoostWeights } from './settings'
import type { UnitPayload } from './types'

export type Area = 'central' | 'all-states'

export interface ScopeInput {
  organizationId: string
  /** The state the user chose: the Bylaws tab dropdown or a state given in an earlier chat turn. */
  chosenState?: string
  area?: Area
  question: string
  /** Folder-policy ACL as a path list, when the caller has one (NAS). Bylaws: none. */
  accessPaths?: string[]
}

export interface ScopePolicy {
  /** Access + verified-exclusion: the filter every sub-query carries. */
  hard: QdrantFilter
  /** The scoped (preference) pass: hard + preferred documents; null when there is nothing to prefer. */
  scoped: QdrantFilter | null
  /** What soft boosts aim at. */
  target: { state?: string; city?: string; chosen: boolean }
  /** States the question names (for grouping and for the trace). */
  namedStates: string[]
  /** What the hard filter excludes, for the filter trace event. */
  exclusion: { kind: 'none' | 'verified-other-state' | 'verified-any-state'; state?: string }
}

/** National document types: never a state's, always reachable. */
export const NATIONAL_DOC_TYPES = ['national_code', 'model_regulation', 'act']

/** The ONE place that says whether a state tag is trusted (RT2-16). */
export function isVerifiedStateTag(p: Pick<UnitPayload, 'jurisdictionState' | 'jurisdictionStateVerified'>): boolean {
  return !!p.jurisdictionState && p.jurisdictionStateVerified === true
}

const VERIFIED = { key: 'jurisdictionStateVerified', match: { value: true } }

export function buildScopePolicy(input: ScopeInput): ScopePolicy {
  const access: unknown[] = [{ key: 'organizationId', match: { value: input.organizationId } }]
  if (input.accessPaths) access.push({ key: 'path', match: { any: input.accessPaths } })
  const places = placesIn(input.question)
  const namedStates = places.states
  const city = places.matches.find((m) => m.city && (!input.chosenState || m.state === input.chosenState))?.city

  let exclusion: ScopePolicy['exclusion'] = { kind: 'none' }
  const mustNot: unknown[] = []
  if (input.chosenState) {
    exclusion = { kind: 'verified-other-state', state: input.chosenState }
    mustNot.push({ must: [VERIFIED], must_not: [{ key: 'jurisdictionState', match: { value: input.chosenState } }] })
  } else if (input.area === 'central') {
    exclusion = { kind: 'verified-any-state' }
    mustNot.push(VERIFIED)
  }
  const hard: QdrantFilter = { must: access, ...(mustNot.length ? { must_not: mustNot } : {}) }

  // The state soft scope aims at: the chosen one, else the one state the question names.
  const inferred = namedStates.length === 1 ? namedStates[0] : undefined
  const targetState = input.chosenState ?? (input.area ? undefined : inferred)
  let scoped: QdrantFilter | null = null
  if (targetState) {
    scoped = {
      ...hard,
      should: [
        { key: 'jurisdictionState', match: { value: targetState } },
        { is_empty: { key: 'jurisdictionState' } },
        { key: 'docType', match: { any: NATIONAL_DOC_TYPES } },
      ],
    }
  } else if (input.area === 'central') {
    scoped = { ...hard, should: [{ is_empty: { key: 'jurisdictionState' } }, { key: 'docType', match: { any: NATIONAL_DOC_TYPES } }] }
  } else if (input.area === 'all-states') {
    scoped = { ...hard, must_not: [...mustNot, { is_empty: { key: 'jurisdictionState' } }] }
  }
  return {
    hard,
    scoped,
    target: { ...(targetState ? { state: targetState } : {}), ...(city ? { city } : {}), chosen: !!input.chosenState },
    namedStates,
    exclusion,
  }
}

const IN_FORCE_TYPES = new Set(['bylaw', 'zoning_regulation', 'master_plan', 'amendment', 'government_order', 'gazette', 'national_code'])
const IN_FORCE_STATUS = new Set(['notified'])

/** A document type that is law in force (not a model, guide or reference book). */
export function isInForceDocType(docType: string | null | undefined): boolean {
  return !!docType && IN_FORCE_TYPES.has(docType)
}

/**
 * The soft multiplier for one unit of the SCOPED list (never the unscoped
 * one): 1 + sum of weighted features, times the unverified-other-state
 * penalty when a state was chosen. `recency` is the document year scaled to
 * 0..1 within the candidate set ([minYear, maxYear]).
 */
export function softMultiplier(
  p: UnitPayload,
  policy: Pick<ScopePolicy, 'target'>,
  w: SoftBoostWeights,
  unverifiedPenalty: number,
  years: { min: number; max: number } | null,
): number {
  const t = policy.target
  let m = 1
  if (t.state && p.jurisdictionState === t.state) m += w.state
  if (t.city && p.jurisdictionCity === t.city) m += w.city
  if (p.docType && IN_FORCE_TYPES.has(p.docType)) m += w.docType
  if (p.status && IN_FORCE_STATUS.has(p.status) && !p.superseded) m += w.status
  if (years && p.year && years.max > years.min) m += w.recency * ((p.year - years.min) / (years.max - years.min))
  if (t.chosen && t.state && p.jurisdictionState && p.jurisdictionState !== t.state && !isVerifiedStateTag(p)) m *= unverifiedPenalty
  return m
}

/**
 * Whether a payload passes a hard filter as built above (for audits and for
 * the fixture search in the tests; Qdrant applies the real filter).
 */
export function passesFilter(p: UnitPayload, f: QdrantFilter): boolean {
  const cond = (c: unknown): boolean => {
    const x = c as Record<string, unknown>
    if ('must' in x || 'must_not' in x || 'should' in x) return passesFilter(p, x as QdrantFilter)
    if ('is_empty' in x) {
      const v = (p as unknown as Record<string, unknown>)[(x.is_empty as { key: string }).key]
      return v === undefined || v === null || (Array.isArray(v) && v.length === 0)
    }
    const v = (p as unknown as Record<string, unknown>)[x.key as string]
    const m = x.match as { value?: unknown; any?: unknown[] }
    if ('value' in m) return v === m.value
    if (m.any) return m.any.includes(v)
    return false
  }
  if (f.must && !f.must.every(cond)) return false
  if (f.must_not && f.must_not.some(cond)) return false
  if (f.should && f.should.length && !f.should.some(cond)) return false
  return true
}
