/**
 * Expand-then-deploy guard for RagDocument (red team RT-B-02,
 * docs/quality/MERGE-ORDER.md).
 *
 * Registry v2 adds workId, validDuring, amendsIds, instrumentKind and
 * copyClusterId (prisma/manual/2026-12-15-rag-registry-v2.sql). Prisma reads
 * every model column when a call has no select, so until the owner applies
 * that SQL every such read would fail (admin registry list/detail/edit,
 * ingest dates). This query extension gives those calls the v1 columns while
 * the v2 columns are missing (one cached information_schema check), and does
 * nothing once they exist. validDuring is Unsupported in Prisma and never read.
 *
 * Writes: Prisma create cannot write the v1 table (it sends the amendsIds
 * default); lib/registry/ingest.ts inserts v1 columns directly instead.
 */
import { Prisma } from '@prisma/client'

import { hasColumns, type SchemaProbeClient } from '@/lib/schema-features'

export const REGISTRY_V2_SQL = '2026-12-15-rag-registry-v2.sql'

/** Prisma-visible columns added by registry v2. */
export const REGISTRY_V2_COLUMNS = ['workId', 'amendsIds', 'instrumentKind', 'copyClusterId'] as const

/** RagDocument columns on main before registry v2. */
export const REGISTRY_V1_COLUMNS = [
  'id', 'organizationId', 'collection', 'server', 'path', 'fileName', 'sha256', 'instrumentId', 'title',
  'jurisdictionState', 'jurisdictionCity', 'authority', 'docType', 'status', 'notificationNo', 'gazetteDate',
  'effectiveFrom', 'effectiveTo', 'year', 'dateSource', 'familyId', 'supersedesId', 'amendsId', 'inheritsFromId',
  'sourceUrl', 'publishedOn', 'downloadedAt', 'authoritativeLanguage', 'languages', 'evidence', 'reviewStatus',
  'reviewNote', 'reviewedBy', 'reviewedAt', 'version', 'createdAt', 'updatedAt',
] as const

const ROW_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'create', 'update', 'upsert', 'delete'])
const V1_SELECT: Readonly<Record<string, true>> = Object.freeze(Object.fromEntries(REGISTRY_V1_COLUMNS.map((c) => [c, true as const])))

/** The args to use on a v1 database: row-returning calls without a select get the v1 columns (plus any include). */
export function legacyRegistryArgs<A>(operation: string, args: A): A {
  const a = (args ?? {}) as Record<string, unknown>
  if (!ROW_OPS.has(operation) || a.select) return args
  const { include, ...rest } = a
  return { ...rest, select: { ...V1_SELECT, ...((include as Record<string, unknown> | undefined) ?? {}) } } as A
}

/** Query extension for the app client; probe is the base client (information_schema). */
export function registryExpandGuard(probe: SchemaProbeClient) {
  return Prisma.defineExtension({
    name: 'registry-v2-expand-guard',
    query: {
      ragDocument: {
        async $allOperations({ operation, args, query }) {
          if (!ROW_OPS.has(operation) || (args as { select?: unknown } | undefined)?.select) return query(args)
          if (await hasColumns('RagDocument', REGISTRY_V2_COLUMNS, probe)) return query(args)
          return query(legacyRegistryArgs(operation, args))
        },
      },
    },
  })
}
