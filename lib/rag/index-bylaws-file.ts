/**
 * Ingestion for the Trijya bylaws RAG — a separate pipeline from the general
 * NAS index (own Qdrant collection, own tracking table) so bylaws answers are
 * never diluted by unrelated drawings and specs.
 *
 * Shares its flow with the general indexer via ./index-core.ts; the separation
 * is in WHERE results are stored, not in a second copy of the logic.
 */
import { prisma } from '@/lib/db'
import { isEmbeddingConfigured } from './embeddings'
import { recordIngestDate } from '@/lib/registry/ingest'
import { getPassage, isQdrantConfigured, BYLAWS_COLLECTION } from './qdrant'
import { indexFile, type IndexOutcome, type PreExtracted, type Tracker } from './index-core'
import { projectionWriterEnabled, registryProjectionHook, type ProjectionHook } from '@/lib/registry/projection-writer'
import { loadRegistryRowsV2 } from '@/lib/registry/projection-store'
import { runWithOrg } from '@/lib/tenant-context'

export function isBylawsIndexingEnabled(): boolean {
  return isEmbeddingConfigured() && isQdrantConfigured()
}

const tracker: Tracker = {
  find: (key) =>
    prisma.bylawsIndexedFile.findUnique({
      where: { organizationId_server_path: key },
      select: { status: true, contentHash: true },
    }),
  save: async (key, data) => {
    await prisma.bylawsIndexedFile.upsert({
      where: { organizationId_server_path: key },
      create: { ...key, ...data },
      update: data,
    })
  },
}

/** One writer (plan P2 S2.04/S2.06): with FORGE_INGEST_PROJECTION=1 every
 * bylaws payload is the registry projection's (approved registry rows only). */
let projectionHook: ProjectionHook | null = null
function bylawsProjection(): ProjectionHook | undefined {
  if (!projectionWriterEnabled()) return undefined
  projectionHook ??= registryProjectionHook((org) => runWithOrg(org, () => loadRegistryRowsV2(prisma as unknown as Parameters<typeof loadRegistryRowsV2>[0], org, 'bylaws', true)))
  return projectionHook
}

/** Index (or re-index) one bylaws file. Returns what happened, so callers such
 * as the backfill route can report real outcomes instead of assuming success.
 * Pass `preExtracted` instead of `bytes` for a file whose text was already
 * pulled on the NAS connector (large or scanned PDFs — see nasExtractText). */
export function indexBylawsFile(
  organizationId: string,
  server: string,
  path: string,
  bytesOrText: Buffer | PreExtracted,
): Promise<IndexOutcome> {
  const isPreExtracted = !Buffer.isBuffer(bytesOrText)
  return indexFile({
    organizationId, server, path,
    bytes: isPreExtracted ? undefined : bytesOrText,
    preExtracted: isPreExtracted ? bytesOrText : undefined,
    collection: BYLAWS_COLLECTION, tracker, enabled: isBylawsIndexingEnabled(), projection: bylawsProjection(),
  }).then((outcome) => {
    // Real dates at ingest (lib/registry/ingest.ts): from the title page just indexed. Never blocks or fails indexing.
    if (outcome.status === 'indexed') void recordDateAfterIndex(organizationId, server, path)
    return outcome
  })
}

async function recordDateAfterIndex(organizationId: string, server: string, path: string): Promise<void> {
  try {
    const first = await Promise.all([0, 1].map((i) => getPassage(organizationId, server, path, i, BYLAWS_COLLECTION)))
    await recordIngestDate(organizationId, server, path, first.map((p) => p?.text ?? '').join('\n'))
  } catch (e) {
    console.warn('[registry] title page not read after indexing:', (e as Error).message.slice(0, 200))
  }
}

/** Whether a bylaws file is in the index. */
export async function isBylawsFileIndexed(organizationId: string, server: string, path: string): Promise<boolean> {
  const row = await tracker.find({ organizationId, server, path })
  return row?.status === 'INDEXED'
}

/** Write a PENDING row before a fire-and-forget index kicks off, so a crash
 * mid-flight leaves a real row to retry instead of silence — see
 * app/api/cron/rag-retry/route.ts. */
export async function markBylawsPending(organizationId: string, server: string, path: string): Promise<void> {
  const key = { organizationId, server, path }
  await prisma.bylawsIndexedFile.upsert({
    where: { organizationId_server_path: key },
    create: { ...key, status: 'PENDING', contentHash: '' },
    update: { status: 'PENDING', retryCount: 0, nextRetryAt: null }, // same as markNasPending
  })
}
