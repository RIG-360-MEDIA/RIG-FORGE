/**
 * Retrieval v2 behind the v1 retrieval contract (plan ST1.03.06): the one
 * flag-gated call in lib/rag/answer.ts retrieve() hands bylaws questions
 * here when RAG_RETRIEVAL_V2=1. The answer path sees a RagRetrieval as before:
 *   - passages from the v2 units (representative copy), with registry
 *     version labels, the applicable row from the matcher features, and the
 *     amendment slips that amend them (as v1 withAmendments);
 *   - allMatched = the coverage signal (reranker max score against T, or the
 *     matcher's row match when the gate is off), so the prompt's caution line
 *     is unchanged and fires in the same cases (RT1-04);
 *   - with RAG_CONTEXT_V2=1, passages chosen and expanded by the token budget.
 * NAS search never comes here (v1 until P6).
 */
import { countTokens } from '@/lib/llm/tokenizer'
import { getOrgId } from '@/lib/tenant-context'

import type { BylawsArea, RagPassage, RagRetrieval } from '../answer'
import { getPassage, listDocumentPassages, type ChunkPayload } from '../qdrant'
import { describeConstraints, isConstrained } from '../query-match'
import { amendingNames, loadVersionIndex, versionIndexFrom, versionOf, withAmendingPassages, type VersionIndex } from '../versions'
import { documentYear } from '../years'
import { matchFeatures, missingTopics, questionConstraints } from './boost-features'
import { assembleContext, needsExpansion, passageBudget, sanitizeDocumentText } from './context-v2'
import { liveDeps, rerankBreaker } from './qdrant-deps'
import type { RerankBreaker } from './rerank-gate'
import { retrieveV2, type V2Deps } from './retrieve-v2'
import { v2Settings } from './settings'
import type { RetrieveV2Result, UnitPayload } from './types'

export interface RetrievalV2Info {
  degraded: boolean
  degradedReasons: string[]
  collection: string
  coverage: RetrieveV2Result['coverage']
  units: Array<{ pointId: string; docIds: string[]; states: string[]; textHash: string; scores: RetrieveV2Result['units'][number]['scores'] }>
  events: RetrieveV2Result['events']
  ms: RetrieveV2Result['ms']
  context?: { budget: number; tokens: number; dropped: number; expanded: number; truncated: number; estimated: boolean }
}

export type RagRetrievalV2 = RagRetrieval & { retrievalV2: RetrievalV2Info }

/** Neighbour passages for context expansion (chunkIndex - 1 and + 1). */
export type NeighbourFetch = (p: RagPassage, collection: string) => Promise<{ before: string; after: string }>

const liveNeighbours: NeighbourFetch = async (p, collection) => {
  const org = getOrgId()
  const [b, a] = await Promise.all([
    p.chunkIndex > 0 ? getPassage(org, p.server, p.path, p.chunkIndex - 1, collection).catch(() => null) : Promise.resolve(null),
    getPassage(org, p.server, p.path, p.chunkIndex + 1, collection).catch(() => null),
  ])
  return { before: b?.text ?? '', after: a?.text ?? '' }
}

export interface CompatDeps {
  v2: V2Deps
  neighbours: NeighbourFetch
  amendments: (collection: string, path: string) => Promise<ChunkPayload[]>
  /** Tokens of the fixed prompt around the passages for this retrieval (the answer path's own prompt). */
  fixedPromptTokens: (r: RagRetrieval, question: string) => Promise<number>
  /** Registry facts of every document in the collection (v1 loadVersionIndex). */
  versionIndex: (collection: string) => Promise<VersionIndex>
  organizationId: () => string
}

const liveFixedPromptTokens = async (r: RagRetrieval, question: string): Promise<number> => {
  const { buildAnswerMessages } = await import('../answer')
  const msgs = buildAnswerMessages({ ...r, passages: [] }, question, [], 'the firm')
  const system = msgs.find((m) => m.role === 'system')?.content
  return countTokens(typeof system === 'string' ? system : '').tokens + 16
}

export const liveCompatDeps: CompatDeps = {
  v2: liveDeps,
  neighbours: liveNeighbours,
  amendments: (collection, path) => listDocumentPassages(getOrgId(), collection, path),
  fixedPromptTokens: liveFixedPromptTokens,
  versionIndex: (collection) => loadVersionIndex(getOrgId(), collection),
  organizationId: getOrgId,
}

function toPassage(p: UnitPayload, score: number, versions: VersionIndex, c: ReturnType<typeof questionConstraints>, sanitize: boolean): RagPassage {
  const year = p.year ?? documentYear(p.path)
  const f = matchFeatures(p.text, c)
  return {
    ...versionOf(p.path, versions, year),
    server: p.server, path: p.path, fileName: p.fileName, chunkIndex: p.chunkIndex, score,
    text: sanitize ? sanitizeDocumentText(p.text) : p.text,
    ...(f.matchedRow ? { matchedRow: f.matchedRow } : {}),
    ...(f.section ? { section: f.section } : {}),
    ...(f.values ? { values: f.values } : {}),
  }
}

/**
 * RAG_RERANK_FALLBACK=v1 (T1): the reason to answer a request from the v1
 * retrieval (the B0 preset) instead of v2, or null. Before v2 runs: the
 * reranker's breaker is open (it failed 5 times in 60 s), so v2 would only
 * reach the fused order, which measured below B0. After: the gate degraded
 * on this request (timeout, error, GPU unavailable).
 */
export function v1FallbackBeforeV2(env: Record<string, string | undefined> = process.env, breaker: Pick<RerankBreaker, 'state'> = rerankBreaker): string | null {
  const s = v2Settings(env)
  if (!s.rerankGate || s.rerank.fallback !== 'v1') return null
  return breaker.state === 'open' ? 'reranker breaker open' : null
}

export function v1FallbackAfterV2(r: Pick<RetrievalV2Info, 'degradedReasons'> | { retrievalV2: Pick<RetrievalV2Info, 'degradedReasons'> }, env: Record<string, string | undefined> = process.env): string | null {
  const s = v2Settings(env)
  if (!s.rerankGate || s.rerank.fallback !== 'v1') return null
  const reasons = 'retrievalV2' in r ? r.retrievalV2.degradedReasons : r.degradedReasons
  return reasons.find((x) => x.startsWith('reranker:')) ?? null
}

export async function retrieveBylawsV2(
  query: string, limit: number, opts: { state?: string; area?: BylawsArea } = {}, deps: CompatDeps = liveCompatDeps,
): Promise<RagRetrievalV2> {
  const s = v2Settings()
  const state = opts.state
  const area = state ? undefined : opts.area
  const want = s.contextV2 ? Math.max(limit, s.context.maxUnits) : limit
  const r = await retrieveV2({ organizationId: deps.organizationId(), question: query, limit: want, ...(state ? { state } : {}), ...(area ? { area } : {}) }, deps.v2)
  // The collection's registry facts (amendment slips are rarely among the units), plus the units' own.
  const versions: VersionIndex = new Map([
    ...versionIndexFrom(r.units.flatMap((u) => u.members) as unknown as Array<Record<string, unknown>>),
    ...(await deps.versionIndex(r.collection).catch(() => new Map() as VersionIndex)),
  ])
  const c = questionConstraints(query)
  let passages = r.units.map((u) => toPassage(u.payload, u.scores.final, versions, c, s.contextV2))
  passages = await withAmendmentsV2(passages, versions, r.collection, deps)
  const missing = missingTopics(c, passages.map((p) => p.text))
  const base: RagRetrieval = {
    source: 'bylaws',
    query,
    ...(state ? { state } : {}),
    ...(area ? { area } : {}),
    requirement: isConstrained(c) ? describeConstraints(c) : null,
    allMatched: r.coverage.covered,
    ...(missing.length ? { missing: describeConstraints({ ...c, topics: missing }) } : {}),
    passages,
  }
  const info: RetrievalV2Info = {
    degraded: r.degraded, degradedReasons: r.degradedReasons, collection: r.collection, coverage: r.coverage, events: r.events, ms: r.ms,
    units: r.units.map((u) => ({ pointId: u.pointId, docIds: u.docIds, states: u.states, textHash: u.textHash, scores: u.scores })),
  }
  if (!s.contextV2) return { ...base, retrievalV2: info }

  const budget = passageBudget({
    windowTokens: s.context.windowTokens, outputReserveTokens: s.context.outputReserveTokens, historyReserveTokens: s.context.historyReserveTokens,
    fixedPromptTokens: await deps.fixedPromptTokens(base, query), questionTokens: countTokens(query).tokens,
  })
  const neighbours = new Map<RagPassage, { before: string; after: string }>()
  if (s.context.expandNeighbours) {
    await Promise.all(passages.filter((p) => needsExpansion(p.text)).map(async (p) => {
      const n = await deps.neighbours(p, r.collection).catch(() => ({ before: '', after: '' }))
      if (n.before || n.after) neighbours.set(p, { before: sanitizeDocumentText(n.before), after: sanitizeDocumentText(n.after) })
    }))
  }
  const { renderPassages } = await import('../answer')
  const withText = (p: RagPassage, expanded: boolean, truncateTo?: number): RagPassage => {
    const n = expanded ? neighbours.get(p) : undefined
    const text = n ? [n.before, p.text, n.after].filter(Boolean).join('\n') : p.text
    return { ...p, text: truncateTo !== undefined ? `${text.slice(0, truncateTo)} …` : text }
  }
  const assembled = assembleContext(passages, {
    budget,
    count: (t) => countTokens(t),
    render: (p, expanded, truncateTo) => renderPassages([withText(p, expanded, truncateTo)], state, area),
    canExpand: (p) => neighbours.has(p),
    textLength: (p) => p.text.length,
    minUnits: s.context.minUnits,
  })
  const kept = assembled.items.map((x) => withText(x.item, x.expanded, x.truncatedTo))
  info.context = { budget, tokens: assembled.tokens, dropped: assembled.dropped, expanded: assembled.expandedCount, truncated: assembled.truncatedCount, estimated: assembled.estimated }
  info.events = [...info.events, { stage: 'context', data: info.context }]
  return { ...base, passages: kept, retrievalV2: info }
}

/** v1 withAmendments (lib/rag/answer.ts), on the v2 passages: the slips amending a found clause, before it. */
async function withAmendmentsV2(passages: RagPassage[], versions: VersionIndex, collection: string, deps: CompatDeps): Promise<RagPassage[]> {
  const names = amendingNames(passages, versions)
  if (!names.length) return passages
  const amending = new Map<string, RagPassage[]>()
  for (const [path, v] of versions) {
    if (!names.includes(v.fileName) || v.copyOf) continue
    try {
      const rows = await deps.amendments(collection, path)
      const c = questionConstraints('')
      amending.set(v.fileName, [...(amending.get(v.fileName) ?? []), ...rows.map((row) => toPassage(row as UnitPayload, 0, versions, c, false))])
    } catch (e) {
      console.warn('[rag-v2] amending document not read:', (e as Error).message.slice(0, 160))
    }
  }
  return withAmendingPassages(passages, versions, amending)
}
