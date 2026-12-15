/**
 * data_hash (plan 06 section 1; separate from config_hash): SHA-256 of the
 * canonical JSON of the approved rules (id and every field the answer uses,
 * including the printed text), the registry fields that scope and version
 * resolution read (per document: jurisdictionState, edition fields, approval
 * state) and the answer-shelf entries (id, version). Read in a READ ONLY
 * transaction and cached for 10 minutes.
 *
 * Tables or columns that are not in the database yet (manual SQL not
 * applied) are left out, and the list of what was read is part of the hash
 * input, so adding them later changes the hash instead of hiding.
 */
import { hashOf } from './canonical'

export type DataHashResult =
  | { value: string; at: string; cached: boolean; counts: { rules: number; registry: number; shelf: number | null }; registryFields: string[] }
  | { value: 'unknown'; reason: string }

/** Runs SQL (positional $1 parameters) and returns rows. */
export type ReadQuery = <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>

export const DATA_HASH_TTL_MS = 10 * 60 * 1000

const RULE_SELECT = `SELECT "id", "organizationId", "documentId", "parameter", "useType", "terrain",
       "plotAreaRange"::text AS "plotAreaRange", "roadWidthRange"::text AS "roadWidthRange",
       "otherConditions"::text AS "otherConditions", "value"::text AS "value", "valueText", "unitSi",
       "page", "originalText", "effectiveFrom"::text AS "effectiveFrom", "effectiveTo"::text AS "effectiveTo",
       "supersedesRuleId"
  FROM "Rule" WHERE "reviewStatus" = 'approved' ORDER BY "organizationId", "id"`

/** RagDocument fields read by scope (state) and version (edition, supersession, approval) resolution. */
export const REGISTRY_FIELDS = [
  'collection', 'jurisdictionState', 'status', 'reviewStatus', 'version', 'familyId', 'supersedesId', 'amendsId',
  'inheritsFromId', 'year', 'gazetteDate', 'publishedOn', 'effectiveFrom', 'effectiveTo', 'dateSource',
] as const

export interface DataSnapshot { hash: string; counts: { rules: number; registry: number; shelf: number | null }; registryFields: string[] }

export async function computeDataHash(query: ReadQuery): Promise<DataSnapshot> {
  const tables = new Set((await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    ['Rule', 'RagDocument', 'ApprovedAnswer'],
  )).map((r) => r.table_name))

  const rules = tables.has('Rule') ? await query(RULE_SELECT) : []

  let registryFields: string[] = []
  let registry: Record<string, unknown>[] = []
  if (tables.has('RagDocument')) {
    const present = new Set((await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'RagDocument'`,
    )).map((r) => r.column_name))
    registryFields = REGISTRY_FIELDS.filter((f) => present.has(f))
    const cols = registryFields.map((f) => `"${f}"::text AS "${f}"`).join(', ')
    registry = await query(`SELECT "id", "organizationId"${cols ? ', ' + cols : ''} FROM "RagDocument" ORDER BY "organizationId", "id"`)
  }

  const shelf = tables.has('ApprovedAnswer')
    ? await query(`SELECT "id", "version"::text AS "version" FROM "ApprovedAnswer" ORDER BY "id"`)
    : null

  const hash = hashOf({
    tables: [...tables].sort(),
    rules,
    registry: { fields: registryFields, rows: registry },
    shelf,
  })
  return { hash, counts: { rules: rules.length, registry: registry.length, shelf: shelf ? shelf.length : null }, registryFields }
}

/** A 10-minute cache around computeDataHash; concurrent callers share one read. */
export function cachedDataHash(read: () => Promise<DataSnapshot>, now: () => number = Date.now, ttlMs = DATA_HASH_TTL_MS) {
  let cache: { at: number; result: DataSnapshot } | null = null
  let inflight: Promise<DataSnapshot> | null = null
  return async (): Promise<DataHashResult> => {
    const t = now()
    if (cache && t - cache.at < ttlMs) return toResult(cache.result, cache.at, true)
    try {
      inflight ??= read().finally(() => { inflight = null })
      const result = await inflight
      cache = { at: now(), result }
      return toResult(result, cache.at, false)
    } catch (err) {
      console.error('[config-status] data_hash read failed', err instanceof Error ? err.message : 'error')
      return { value: 'unknown', reason: 'database read failed' }
    }
  }
}

function toResult(r: DataSnapshot, at: number, cached: boolean): DataHashResult {
  return { value: r.hash, at: new Date(at).toISOString(), cached, counts: r.counts, registryFields: r.registryFields }
}
