/**
 * NAS retrieval v2 (plan P6 ST6.06.01-06): dense + BM25 over a versioned NAS
 * collection, reciprocal rank fusion, reranker on a structured input, soft
 * boosts, with the folder-policy filter inside both searches and a post-check.
 *
 * Access is never weaker than today's:
 *   - no principal, a principal of another company, no filter, or any search
 *     or permission-read error -> no results (fail closed);
 *   - the user and the policies are read fresh for every query
 *     (searchNasForUser + search-access.ts), so revocation is immediate (RT-B-06);
 *   - both channels use the SAME acl filter (acl-filter.ts);
 *   - every hit is re-checked: company equal to the caller's (RT-B-05), the
 *     whole filter (must + must_not), its folder keys consistent with its own
 *     server and path (missing or stale folder data, RT-B-07), and
 *     decideAccess (identity-document rule included); a hit that fails is
 *     dropped and counted as a filter leak, which callers log as an alert (it
 *     means the index and policies disagree);
 *   - copies listed on a merged point are shown only where the user may read.
 * Ranking: RRF (k = 60, Cormack et al. 2009), then the reranker scores
 * "title | doc type | project | page | text" (ST6.06.06); boosts are small and
 * only from fields the projection accepted (auto/approved). "Latest" questions
 * prefer is_latest_revision.
 *
 * Behind NAS_RETRIEVAL_V2 (default off). Search, rerank and embedding are
 * injected, so this module has no network code of its own.
 */
import { filterAllows, folderKeys, nasAclFilter, ACL_FIELD, type QdrantFilter } from './acl-filter'
import { decideAccess, type FolderPolicy, type Principal } from './folder-policy'
import { readNasSearchAccess, type NasAccessRepo } from './search-access'

export const RRF_K = 60

export interface NasPayload {
  server: string
  path: string
  fileName?: string
  docId?: string
  text: string
  kind?: string
  page?: number | null
  pageEnd?: number | null
  contextPrefix?: string
  doc_type?: string | null
  project_id?: string | null
  date_doc?: string | null
  drawing_no?: string | null
  revision?: string | null
  is_latest_revision?: boolean | null
  acl_folders?: string[]
  copies?: { server: string; path: string }[]
  [k: string]: unknown
}

export interface ChannelHit {
  id: string
  score: number
  payload: NasPayload
}

export interface NasSearchDeps {
  dense(query: string, filter: QdrantFilter, limit: number): Promise<ChannelHit[]>
  sparse(query: string, filter: QdrantFilter, limit: number): Promise<ChannelHit[]>
  /** Scores aligned with `inputs`, or null when the reranker is unavailable. */
  rerank(query: string, inputs: string[]): Promise<number[] | null>
}

export interface NasIntent {
  projectId?: string
  docType?: string
}

export interface NasHit extends ChannelHit {
  rrf: number
  rerank: number | null
  final: number
}

export interface NasSearchResult {
  hits: NasHit[]
  /** Hits the search returned that decideAccess refused (should always be 0). */
  filterLeaks: number
  refused?: string
}

export function nasRetrievalV2Enabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NAS_RETRIEVAL_V2 === '1'
}

const LATEST = /\b(latest|newest|current|final|most recent|last revision)\b|नवीनतम|ताज़ा|ताजा|अंतिम/i

export function wantsLatest(query: string): boolean {
  return LATEST.test(query)
}

export function rrfFuse(lists: ChannelHit[][], k = RRF_K): Map<string, { hit: ChannelHit; rrf: number }> {
  const out = new Map<string, { hit: ChannelHit; rrf: number }>()
  for (const list of lists) {
    list.forEach((h, rank) => {
      const cur = out.get(h.id)
      const add = 1 / (k + rank + 1)
      out.set(h.id, { hit: cur?.hit ?? h, rrf: (cur?.rrf ?? 0) + add })
    })
  }
  return out
}

/** Reranker input: title | doc type | project | page | text (ST6.06.06). */
export function rerankInput(p: NasPayload, maxChars = 1500): string {
  const title = p.fileName ?? p.path.split(/[\\/]/).pop() ?? ''
  const page = p.page ? (p.pageEnd && p.pageEnd !== p.page ? `pages ${p.page}-${p.pageEnd}` : `page ${p.page}`) : ''
  const head = [title, p.doc_type, p.project_id, page].filter(Boolean).join(' | ')
  return `${head}\n${p.text}`.slice(0, maxChars)
}

export const BOOSTS = { project: 0.15, docType: 0.1, latest: 0.2, superseded: -0.2 } as const

export function boost(p: NasPayload, intent: NasIntent, latest: boolean): number {
  let b = 0
  if (intent.projectId && p.project_id === intent.projectId) b += BOOSTS.project
  if (intent.docType && p.doc_type === intent.docType) b += BOOSTS.docType
  if (latest && p.drawing_no) b += p.is_latest_revision ? BOOSTS.latest : p.is_latest_revision === false ? BOOSTS.superseded : 0
  return b
}

/**
 * A point's folder data is usable only when it names its server and path and
 * its acl_folders hold every folder key of that server and path. A point
 * without keys, or keyed to an old path after a NAS move or rename, is
 * dropped (RT-B-07). Merged copy clusters carry more keys (each copy's), never
 * fewer, so they pass.
 */
export function folderDataConsistent(p: NasPayload): boolean {
  if (typeof p.server !== 'string' || !p.server.trim() || typeof p.path !== 'string' || !p.path.trim()) return false
  const keys = p[ACL_FIELD]
  if (!Array.isArray(keys) || keys.length === 0) return false
  const have = new Set(keys)
  return folderKeys(p.server, p.path).every((k) => have.has(k))
}

/**
 * The entry point for a signed-in user's NAS search: reads the user and the
 * policies fresh (no cache) and searches. A failed permission read returns
 * nothing (fail closed, no stale copy).
 */
export async function searchNasForUser(
  deps: NasSearchDeps,
  repo: NasAccessRepo,
  args: { organizationId: string; userId: string; query: string; limit?: number; intent?: NasIntent },
): Promise<NasSearchResult> {
  let access
  try {
    access = await readNasSearchAccess(repo, args.userId, args.organizationId)
  } catch (e) {
    return { hits: [], filterLeaks: 0, refused: `permissions could not be read: ${(e as Error).message.slice(0, 200)}` }
  }
  return searchNas(deps, { organizationId: args.organizationId, query: args.query, policies: access.policies, principal: access.principal, limit: args.limit, intent: args.intent })
}

export async function searchNas(
  deps: NasSearchDeps,
  args: { organizationId: string; query: string; policies: readonly FolderPolicy[]; principal: Principal | null; limit?: number; intent?: NasIntent },
): Promise<NasSearchResult> {
  const limit = args.limit ?? 8
  const filter = nasAclFilter(args.organizationId, args.policies, args.principal)
  if (!filter || !args.principal) return { hits: [], filterLeaks: 0, refused: 'no principal' }
  const who = args.principal
  if (who.organizationId !== args.organizationId) return { hits: [], filterLeaks: 0, refused: 'principal of another company' }
  let dense: ChannelHit[]
  let sparse: ChannelHit[]
  try {
    ;[dense, sparse] = await Promise.all([deps.dense(args.query, filter, limit * 4), deps.sparse(args.query, filter, limit * 4)])
  } catch (e) {
    return { hits: [], filterLeaks: 0, refused: `search failed: ${(e as Error).message}` }
  }
  let leaks = 0
  const allowed = (h: ChannelHit) => {
    const ok = h.payload.organizationId === args.organizationId
      && folderDataConsistent(h.payload)
      && filterAllows(filter, h.payload)
      && decideAccess(args.policies, who, h.payload.server, h.payload.path).allowed
    if (!ok) leaks++
    return ok
  }
  const fused = [...rrfFuse([dense.filter(allowed), sparse.filter(allowed)]).values()]
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, limit * 3)
  let scores: number[] | null = null
  try {
    scores = fused.length ? await deps.rerank(args.query, fused.map((f) => rerankInput(f.hit.payload))) : null
  } catch {
    scores = null // rerank is an ordering aid: without it, RRF order stands
  }
  const latest = wantsLatest(args.query)
  const intent = args.intent ?? {}
  const maxRrf = fused.length ? fused[0]!.rrf : 1
  const hits: NasHit[] = fused.map((f, i) => {
    const base = scores && scores[i] !== undefined ? scores[i]! : f.rrf / maxRrf
    const copies = (f.hit.payload.copies ?? []).filter((c) => decideAccess(args.policies, who, c.server, c.path).allowed)
    return {
      ...f.hit,
      payload: { ...f.hit.payload, copies },
      rrf: f.rrf,
      rerank: scores ? scores[i] ?? null : null,
      final: base + boost(f.hit.payload, intent, latest),
    }
  })
  hits.sort((a, b) => b.final - a.final)
  return { hits: hits.slice(0, limit), filterLeaks: leaks }
}
