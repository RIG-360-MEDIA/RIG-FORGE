/**
 * The registry as the answer path sees it, behind flags (plan P2 S2.03
 * ST2.03.03 d/h; S2.08). Called once per bylaws search on the version index
 * read from the payloads (lib/rag/versions.ts). With every flag off it returns
 * the index it was given, unchanged (today's behaviour).
 *
 *   REGISTRY_APPROVAL_V2=1  the hard filters (state, city, type) use only
 *       values a person approved in the field review queue (RagFieldValue).
 *       A field nobody approved is no hard filter: the document stays in its
 *       folder's state scope, where the folder's preferred boost still ranks
 *       it (a soft boost, not a filter). An approved value is used even when
 *       the payload says otherwise. Fail-soft: if the approved values cannot
 *       be read, today's index is used and the error is logged.
 *   RAG_VERSION_RESOLVER=1  (S2.08) which edition of each work is in force on
 *       the date the question asks about (default today) comes from the
 *       approved lineage (validDuring), not from payload stamps:
 *       lib/registry/version-resolver.ts. Fail-soft the same way.
 */
import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'

import type { DocVersion, VersionIndex } from '@/lib/rag/versions'

import { applyResolver, parseAsOf, type Edition } from './version-resolver'

export const APPROVAL_FIELDS = ['jurisdictionState', 'jurisdictionCity', 'docType'] as const

export function approvalV2Enabled(): boolean {
  return process.env.REGISTRY_APPROVAL_V2?.trim() === '1'
}

export function resolverEnabled(): boolean {
  return process.env.RAG_VERSION_RESOLVER?.trim() === '1'
}

/** A new index whose filter fields are the approved values (by docId) or null. The input is not changed. */
export function applyApprovedFields(index: VersionIndex, approved: Map<string, Record<string, unknown>>): VersionIndex {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const out: VersionIndex = new Map()
  for (const [path, v] of index) {
    const a = approved.get(v.docId) ?? {}
    const next: DocVersion = { ...v, jurisdictionState: str(a.jurisdictionState), jurisdictionCity: str(a.jurisdictionCity), docType: str(a.docType) }
    out.set(path, next)
  }
  return out
}

const TTL_MS = 5 * 60_000
let cache: { org: string; until: number; approved: Map<string, Record<string, unknown>> } | null = null

/** Approved filter-field values by documentId (cached 5 minutes per organisation). */
export async function approvedFilterFields(): Promise<Map<string, Record<string, unknown>>> {
  const org = getOrgId()
  if (cache && cache.org === org && cache.until > Date.now()) return cache.approved
  const rows = await prisma.ragFieldValue.findMany({
    where: { reviewStatus: 'approved', field: { in: [...APPROVAL_FIELDS] } },
    select: { documentId: true, field: true, value: true },
  })
  const approved = new Map<string, Record<string, unknown>>()
  for (const r of rows) approved.set(r.documentId, { ...(approved.get(r.documentId) ?? {}), [r.field]: r.value })
  cache = { org, until: Date.now() + TTL_MS, approved }
  return approved
}

let lineageCache: { org: string; until: number; editions: Edition[] } | null = null

/** Approved, dated editions of every work (cached 5 minutes per organisation). Raw SQL: validDuring is a daterange. */
export async function approvedLineage(): Promise<Edition[]> {
  const org = getOrgId()
  if (lineageCache && lineageCache.org === org && lineageCache.until > Date.now()) return lineageCache.editions
  const rows = await prisma.$queryRawUnsafe<Array<Omit<Edition, 'amendsIds'> & { amendsIds: string[] | null }>>(
    `SELECT "id" AS "docId", "workId", to_char(lower("validDuring"), 'YYYY-MM-DD') AS "validFrom",
            to_char(upper("validDuring"), 'YYYY-MM-DD') AS "validTo", "status", "instrumentKind", "docType", "supersedesId", "amendsIds"
       FROM "RagDocument"
      WHERE "organizationId" = $1 AND "collection" = 'bylaws' AND "reviewStatus" = 'approved' AND "workId" IS NOT NULL`,
    org,
  )
  const editions = rows.map((r) => ({ ...r, amendsIds: r.amendsIds ?? [] }))
  lineageCache = { org, until: Date.now() + TTL_MS, editions }
  return editions
}

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

/** The version index for one question, with the flags applied. All flags off: the same object. */
export async function registryQueryView(index: VersionIndex, question: string): Promise<VersionIndex> {
  if (!index.size || (!approvalV2Enabled() && !resolverEnabled())) return index
  let view = index
  if (approvalV2Enabled()) {
    try {
      const approved = await approvedFilterFields()
      view = applyApprovedFields(view, approved)
      const soft = [...index.values()].filter((v) => v.jurisdictionState && !approved.get(v.docId)?.jurisdictionState).length
      if (soft) console.info(`[registry] REGISTRY_APPROVAL_V2: ${soft} document(s) with an unreviewed state use the folder scope (soft)`)
    } catch (e) {
      console.error('[registry] approved field values not read; using the payload fields:', (e as Error).message.slice(0, 200))
    }
  }
  if (resolverEnabled()) {
    try {
      const asOf = parseAsOf(question, todayIst())
      view = applyResolver(view, await approvedLineage(), asOf)
    } catch (e) {
      console.error('[registry] version resolver skipped; using the payload versions:', (e as Error).message.slice(0, 200))
    }
  }
  return view
}
