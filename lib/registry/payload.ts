/**
 * What the registry puts on each passage in the index (plan S1.4.4; client
 * brief step 3): the document's id, family, status, date and where the date
 * came from, and whether it is superseded and by what. Copied into the Qdrant
 * payloads by scripts/registry-sync-payload.ts (payload only, no
 * re-embedding) and read at query time by lib/rag/versions.ts.
 *
 * Pure: registry rows in, payloads out.
 */

export interface RegistryRow {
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
}

/** The registry fields on a passage. Field names are the payload keys. */
export interface RegistryPayload {
  docId: string
  /** Own id when the document is in no family. */
  familyId: string
  status: string
  /** YYYY-MM-DD or null */
  effectiveFrom: string | null
  year: number | null
  dateSource: string | null
  superseded: boolean
  /** The edition that replaces it (the family's latest in force), when superseded. */
  supersededById: string | null
  supersededByName: string | null
  /** Later G.O.s / amendments in force that change it. */
  amendedByNames: string[]
  /** The family's latest edition in force (or the document alone in its family). */
  latestInFamily: boolean
  registryReview: string
}

/** The payload keys the sync job writes and indexes. */
export const REGISTRY_PAYLOAD_KEYS: Array<keyof RegistryPayload> = [
  'docId', 'familyId', 'status', 'effectiveFrom', 'year', 'dateSource', 'superseded', 'supersededById', 'supersededByName', 'amendedByNames', 'latestInFamily', 'registryReview',
]

/** Payload indexes for filtering: field -> Qdrant schema type. */
export const REGISTRY_PAYLOAD_INDEXES: Record<string, 'keyword' | 'bool' | 'integer'> = {
  docId: 'keyword', familyId: 'keyword', status: 'keyword', superseded: 'bool', dateSource: 'keyword', effectiveFrom: 'keyword', year: 'integer', latestInFamily: 'bool',
}

const iso = (d: Date | string | null): string | null => (d === null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10))
const sortKey = (r: RegistryRow) => iso(r.effectiveFrom) ?? (r.year ? `${r.year}-01-01` : '')

/** Payloads for every row, by row id. */
export function registryPayloads(rows: RegistryRow[]): Map<string, RegistryPayload> {
  const byFamily = new Map<string, RegistryRow[]>()
  for (const r of rows) if (r.familyId) byFamily.set(r.familyId, [...(byFamily.get(r.familyId) ?? []), r])
  const amendedBy = new Map<string, string[]>()
  for (const r of rows) {
    if (r.amendsId && r.status !== 'superseded' && r.status !== 'withdrawn') amendedBy.set(r.amendsId, [...(amendedBy.get(r.amendsId) ?? []), r.fileName])
  }
  // A family's edition in force: the newest dated member that is not superseded,
  // draft or withdrawn, and is not itself an amendment.
  const latestOf = new Map<string, RegistryRow | null>()
  for (const [fam, members] of byFamily) {
    const inForce = members.filter((m) => !m.amendsId && !['superseded', 'draft', 'withdrawn'].includes(m.status) && sortKey(m))
    latestOf.set(fam, inForce.sort((a, b) => sortKey(b).localeCompare(sortKey(a)))[0] ?? null)
  }
  const out = new Map<string, RegistryPayload>()
  for (const r of rows) {
    const latest = r.familyId ? latestOf.get(r.familyId) ?? null : null
    const superseded = r.status === 'superseded'
    out.set(r.id, {
      docId: r.id,
      familyId: r.familyId ?? r.id,
      status: r.status,
      effectiveFrom: iso(r.effectiveFrom),
      year: r.year,
      dateSource: r.dateSource,
      superseded,
      supersededById: superseded && latest && latest.id !== r.id ? latest.id : null,
      supersededByName: superseded && latest && latest.id !== r.id ? latest.fileName : null,
      amendedByNames: amendedBy.get(r.id) ?? [],
      latestInFamily: r.familyId ? latest?.id === r.id : !superseded,
      registryReview: r.reviewStatus,
    })
  }
  return out
}
