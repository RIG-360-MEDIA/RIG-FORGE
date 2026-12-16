/**
 * Registry fields on the index, written at index time (Step 2 of the Forge
 * data plan: the registry is the one truth, the index is derived from it).
 *
 * Until now the registry's fields (state, docType, status, date, family,
 * copyOf, superseded...) reached Qdrant only through the hand-run
 * scripts/registry-sync-payload.ts, and re-indexing a file rewrote its points
 * without them. With RAG_INDEX_STAMP_REGISTRY=1 every bylaws (re)index ends by
 * stamping the document's registry payload (lib/registry/payload.ts, the same
 * function the sync script uses) onto its points.
 *
 * Off by default. With the registry unreachable the index is left as the
 * indexer made it and a loud warning names the file: fields are never silently
 * dropped, and indexing never fails because of the stamp.
 *
 * Kept out of index-core.ts and qdrant.ts on purpose (open branches rewrite
 * both); it is called from index-bylaws-file.ts after a successful index.
 */
import { copyGroups, registryPayloads, type RegistryPayload, type RegistryRow } from './payload'

export const INDEX_STAMP_FLAG = 'RAG_INDEX_STAMP_REGISTRY'

export function indexStampEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env[INDEX_STAMP_FLAG]?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** A RagDocument row as read for the stamp (and by the sync script). */
export interface DbRegistryRow {
  id: string
  server: string
  path: string
  fileName: string
  status: string
  familyId: string | null
  supersedesId: string | null
  amendsId: string | null
  effectiveFrom: Date | string | null
  year: number | null
  dateSource: string | null
  reviewStatus: string
  evidence?: unknown
  jurisdictionState: string | null
  jurisdictionCity: string | null
  docType: string | null
}

export interface DocKey { organizationId: string; server: string; path: string }

/**
 * DB rows -> payload rows. Same-content copy comes from evidence.review.duplicateOf;
 * links to rows that are not in the given set are dropped, so nothing is
 * superseded by, or a copy of, a row that is not here.
 */
export function normalizeRegistryRows(rows: DbRegistryRow[]): RegistryRow[] {
  const ids = new Set(rows.map((r) => r.id))
  const paths = new Set(rows.map((r) => r.path))
  return rows.map(({ evidence, ...r }) => {
    const d = (evidence as { review?: { duplicateOf?: unknown } } | null | undefined)?.review?.duplicateOf
    return {
      ...r,
      duplicateOfPath: typeof d === 'string' && paths.has(d) ? d : null,
      supersedesId: r.supersedesId && ids.has(r.supersedesId) ? r.supersedesId : null,
      amendsId: r.amendsId && ids.has(r.amendsId) ? r.amendsId : null,
    }
  })
}

/** The registry payload of one document (by server + path), or null if it has no row. */
export function stampFor(rows: RegistryRow[], key: Pick<DocKey, 'server' | 'path'>): RegistryPayload | null {
  const row = rows.find((r) => r.server === key.server && r.path === key.path)
  return row ? registryPayloads(rows).get(row.id) ?? null : null
}

export type StampOutcome =
  | { status: 'disabled' }
  | { status: 'stamped'; docId: string }
  | { status: 'not_in_registry' | 'not_approved' | 'registry_unreachable' | 'write_failed'; message: string }

export interface StampDeps {
  env?: Record<string, string | undefined>
  /** All registry rows of the organisation's collection (read-only). */
  loadRows: (organizationId: string) => Promise<DbRegistryRow[]>
  /** Passages of a document in the index (picks which copy stands for a copy group, as the sync job does). */
  countPassages: (key: DocKey) => Promise<number>
  /** Qdrant setPayload on the document's points. */
  writePayload: (key: DocKey, payload: Record<string, unknown>) => Promise<void>
  warn?: (message: string) => void
}

/** Never throws: indexing must not fail because of the stamp. */
export async function stampAfterIndex(key: DocKey, deps: StampDeps): Promise<StampOutcome> {
  if (!indexStampEnabled(deps.env)) return { status: 'disabled' }
  // Plan P2 (branch feat/p2-struct-build): with FORGE_INGEST_PROJECTION=1 the projection is the one writer of the payload; do not write a second, v1 copy over it.
  if ((deps.env ?? process.env).FORGE_INGEST_PROJECTION === '1') return { status: 'disabled' }
  const warn = deps.warn ?? ((m: string) => console.warn(m))
  const fail = (status: 'not_in_registry' | 'not_approved' | 'registry_unreachable' | 'write_failed', why: string): StampOutcome => {
    const message = `[registry-stamp] ${key.path} indexed WITHOUT registry fields: ${why}`
    warn(message)
    return { status, message }
  }
  let rows: DbRegistryRow[]
  try {
    rows = await deps.loadRows(key.organizationId)
  } catch (e) {
    return fail('registry_unreachable', `registry not readable (${(e as Error).message.slice(0, 120)}); run scripts/registry-sync-payload.ts later`)
  }
  const mine = rows.find((r) => r.server === key.server && r.path === key.path)
  if (!mine) return fail('not_in_registry', 'the document is not in the registry (add and review it)')
  // Same rule as the sync job on a live collection: approved rows only (invariant I-5).
  const approved = rows.filter((r) => r.reviewStatus === 'approved')
  if (mine.reviewStatus !== 'approved') return fail('not_approved', `registry review status is "${mine.reviewStatus}", not approved`)
  try {
    let normalized = normalizeRegistryRows(approved)
    const group = copyGroups(normalized)
    const self = normalized.find((r) => r.server === key.server && r.path === key.path)!
    if (group.has(self.id)) {
      // A copy group's head is the copy with most passages in the index: count them for the members.
      const members = normalized.filter((r) => group.get(r.id) === group.get(self.id))
      const counts = await Promise.all(members.map((m) => deps.countPassages({ organizationId: key.organizationId, server: m.server, path: m.path })))
      const byId = new Map(members.map((m, i) => [m.id, counts[i]!]))
      normalized = normalized.map((r) => (byId.has(r.id) ? { ...r, indexedPassages: byId.get(r.id)! } : r))
    }
    const payload = stampFor(normalized, key)
    if (!payload) return fail('not_in_registry', 'no registry payload could be built')
    await deps.writePayload(key, payload as unknown as Record<string, unknown>)
    return { status: 'stamped', docId: payload.docId }
  } catch (e) {
    return fail('write_failed', `stamp not written (${(e as Error).message.slice(0, 120)})`)
  }
}
