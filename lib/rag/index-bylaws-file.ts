/**
 * Ingestion for the Trijya bylaws RAG — a separate pipeline from the general
 * NAS index (own Qdrant collection, own tracking table) so bylaws answers are
 * never diluted by unrelated drawings and specs.
 *
 * Shares its flow with the general indexer via ./index-core.ts; the separation
 * is in WHERE results are stored, not in a second copy of the logic.
 */
import { prisma } from '@/lib/db'
import { runWithOrg } from '@/lib/tenant-context'
import { isEmbeddingConfigured } from './embeddings'
import { recordIngestDate } from '@/lib/registry/ingest'
import { stampAfterIndex, type DocKey } from '@/lib/registry/index-stamp'
import { getClient, getPassage, getWriteClient, isQdrantConfigured, BYLAWS_COLLECTION } from './qdrant'
import { indexFile, type IndexOutcome, type PreExtracted, type Tracker } from './index-core'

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
    collection: BYLAWS_COLLECTION, tracker, enabled: isBylawsIndexingEnabled(),
  }).then((outcome) => {
    // Real dates at ingest (lib/registry/ingest.ts): from the title page just indexed. Never blocks or fails indexing.
    if (outcome.status === 'indexed') void recordDateAfterIndex(organizationId, server, path)
    // Registry fields onto the fresh points (RAG_INDEX_STAMP_REGISTRY=1; off by default). Never blocks or fails indexing.
    if (outcome.status === 'indexed') void stampRegistryAfterIndex({ organizationId, server, path })
    return outcome
  })
}

async function stampRegistryAfterIndex(key: DocKey): Promise<void> {
  const filter = (k: DocKey) => ({ must: [
    { key: 'organizationId', match: { value: k.organizationId } }, { key: 'server', match: { value: k.server } }, { key: 'path', match: { value: k.path } },
  ] })
  await stampAfterIndex(key, {
    loadRows: (org) => runWithOrg(org, () => prisma.ragDocument.findMany({
      where: { organizationId: org, collection: 'bylaws' },
      select: { id: true, server: true, path: true, fileName: true, status: true, familyId: true, supersedesId: true, amendsId: true, effectiveFrom: true, year: true, dateSource: true, reviewStatus: true, evidence: true, jurisdictionState: true, jurisdictionCity: true, docType: true },
    })),
    countPassages: (k) => getClient().count(BYLAWS_COLLECTION, { filter: filter(k), exact: true }).then((c) => c.count),
    writePayload: async (k, payload) => { await getWriteClient().setPayload(BYLAWS_COLLECTION, { payload, filter: filter(k), wait: true }) },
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
