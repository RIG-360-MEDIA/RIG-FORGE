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
  /**
   * The path of the document this one is a same-content copy of (registry
   * review: evidence.review.duplicateOf). The same PDF is often in the
   * library twice under two names; the copies are one document.
   */
  duplicateOfPath?: string | null
  /** Passages of the document in the index (sync job). A copy indexed in full stands for one indexed in part. */
  indexedPassages?: number
  /** Where the document applies (registry review); search narrows a state's documents by them. */
  jurisdictionState?: string | null
  jurisdictionCity?: string | null
  docType?: string | null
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
  /** Set on a same-content copy: the docId of the copy that stands for the document (search leaves the others out). */
  copyOf: string | null
  /** Where it applies and what it is, as reviewed (null when the registry does not say). */
  jurisdictionState: string | null
  jurisdictionCity: string | null
  docType: string | null
  registryReview: string
}

/** The payload keys the sync job writes and indexes. */
export const REGISTRY_PAYLOAD_KEYS: Array<keyof RegistryPayload> = [
  'docId', 'familyId', 'status', 'effectiveFrom', 'year', 'dateSource', 'superseded', 'supersededById', 'supersededByName', 'amendedByNames', 'latestInFamily', 'copyOf', 'jurisdictionState', 'jurisdictionCity', 'docType', 'registryReview',
]

/** Payload indexes for filtering: field -> Qdrant schema type. */
export const REGISTRY_PAYLOAD_INDEXES: Record<string, 'keyword' | 'bool' | 'integer'> = {
  docId: 'keyword', familyId: 'keyword', status: 'keyword', superseded: 'bool', dateSource: 'keyword', effectiveFrom: 'keyword', year: 'integer', latestInFamily: 'bool', copyOf: 'keyword', jurisdictionState: 'keyword', jurisdictionCity: 'keyword', docType: 'keyword',
}

/** Statuses that never make a document a family's edition in force. */
const NOT_IN_FORCE = new Set(['superseded', 'draft', 'withdrawn', 'model'])

const iso = (d: Date | string | null): string | null => (d === null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10))
const sortKey = (r: RegistryRow) => iso(r.effectiveFrom) ?? (r.year ? `${r.year}-01-01` : '')

/**
 * Same-content copies: row id -> the id of the copy that stands for the
 * group (the one the others point at; failing that, the first path). Links
 * are followed both ways and transitively; a link to a row not given is
 * ignored. Rows with no copy are not in the map.
 */
export function copyGroups(rows: RegistryRow[]): Map<string, string> {
  const byPath = new Map(rows.map((r) => [r.path, r]))
  const parent = new Map(rows.map((r) => [r.id, r.id]))
  const find = (id: string): string => {
    let r = id
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  for (const r of rows) {
    const other = r.duplicateOfPath ? byPath.get(r.duplicateOfPath) : undefined
    if (other && other.id !== r.id) parent.set(find(r.id), find(other.id))
  }
  const groups = new Map<string, RegistryRow[]>()
  for (const r of rows) groups.set(find(r.id), [...(groups.get(find(r.id)) ?? []), r])
  const out = new Map<string, string>()
  for (const members of groups.values()) {
    if (members.length < 2) continue
    const pointedAt = new Set(members.map((m) => m.duplicateOfPath).filter(Boolean))
    // The copy with the most passages in the index (an interrupted index run
    // leaves one copy short: NBC 2016 Vol 1 had 1,122 passages under one name
    // and 4,292 under the other); then the original (pointed at by a copy and
    // pointing at none); then pointed at; then the first path.
    const rank = (m: RegistryRow) => [-(m.indexedPassages ?? 0), pointedAt.has(m.path) && !m.duplicateOfPath ? 0 : 1, pointedAt.has(m.path) ? 0 : 1]
    const head = [...members].sort((a, b) => {
      const ra = rank(a), rb = rank(b)
      return ra[0]! - rb[0]! || ra[1]! - rb[1]! || ra[2]! - rb[2]! || a.path.localeCompare(b.path)
    })[0]!
    for (const m of members) out.set(m.id, head.id)
  }
  return out
}

/** Payloads for every row, by row id. */
export function registryPayloads(rows: RegistryRow[]): Map<string, RegistryPayload> {
  const copies = copyGroups(rows)
  const headOf = (id: string) => copies.get(id) ?? id
  const byId = new Map(rows.map((r) => [r.id, r]))
  const byFamily = new Map<string, RegistryRow[]>()
  for (const r of rows) if (r.familyId) byFamily.set(r.familyId, [...(byFamily.get(r.familyId) ?? []), r])
  // Amendments are recorded against one copy of a document; they amend
  // every copy. An amendment that is itself in the library twice is named once.
  const amendedBy = new Map<string, string[]>()
  for (const r of rows) {
    if (!r.amendsId || r.status === 'superseded' || r.status === 'withdrawn') continue
    const target = headOf(r.amendsId)
    const name = byId.get(headOf(r.id))?.fileName ?? r.fileName
    if (!(amendedBy.get(target) ?? []).includes(name)) amendedBy.set(target, [...(amendedBy.get(target) ?? []), name])
  }
  // A family's edition in force: the newest dated member that is not superseded,
  // draft, withdrawn or a model text (not law by itself), and is not itself an amendment.
  const latestOf = new Map<string, RegistryRow | null>()
  for (const [fam, members] of byFamily) {
    const inForce = members.filter((m) => !m.amendsId && !NOT_IN_FORCE.has(m.status) && sortKey(m))
    latestOf.set(fam, inForce.sort((a, b) => sortKey(b).localeCompare(sortKey(a)))[0] ?? null)
  }
  const out = new Map<string, RegistryPayload>()
  for (const r of rows) {
    const latest = r.familyId ? latestOf.get(r.familyId) ?? null : null
    // Every copy of the family's latest edition is the latest edition.
    const isLatest = !!latest && headOf(latest.id) === headOf(r.id) && r.status !== 'superseded'
    // A text of the family whose force was never shown (status unknown or
    // draft), dated before the edition in force, is an older version: it is
    // searched and labelled like a superseded one (e.g. an undated-notification
    // 2017 English text of bye-laws consolidated again in 2019).
    const olderUnproven = (r.status === 'unknown' || r.status === 'draft') && !!latest && !isLatest && !r.amendsId
      && !!sortKey(r) && sortKey(r) < sortKey(latest)
    const superseded = r.status === 'superseded' || olderUnproven
    out.set(r.id, {
      docId: r.id,
      familyId: r.familyId ?? r.id,
      status: r.status,
      effectiveFrom: iso(r.effectiveFrom),
      year: r.year,
      dateSource: r.dateSource,
      superseded,
      supersededById: superseded && latest && headOf(latest.id) !== headOf(r.id) ? latest.id : null,
      supersededByName: superseded && latest && headOf(latest.id) !== headOf(r.id) ? latest.fileName : null,
      amendedByNames: (amendedBy.get(headOf(r.id)) ?? []).filter((n) => n !== r.fileName),
      latestInFamily: r.familyId ? isLatest : !superseded,
      copyOf: copies.has(r.id) && headOf(r.id) !== r.id ? headOf(r.id) : null,
      jurisdictionState: r.jurisdictionState ?? null,
      jurisdictionCity: r.jurisdictionCity ?? null,
      docType: r.docType ?? null,
      registryReview: r.reviewStatus,
    })
  }
  return out
}
