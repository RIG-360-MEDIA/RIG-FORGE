/**
 * The bylaws backfill: find the bylaws folder ("/utility data/By_Laws", see
 * lib/nas/bylaws-crawl.ts) on every NAS drive and index every extractable
 * file in it into the bylaws Qdrant collection. Unchanged files are skipped by
 * content hash, so a run only reads new or changed files and can be repeated
 * at any time. Started by an admin (POST /api/nas/bylaws/reindex) and nightly
 * by the bylaws-sync cron; one run at a time per organisation
 * (lib/rag/reindex-runs.ts).
 */
import { nasServers, nasStartBylawsJob } from '@/lib/nas/client'
import { findBylawsFolder, listFilesRecursiveWithStatus } from '@/lib/nas/bylaws-crawl'
import { isExtractable } from '@/lib/nas/extract'
import { indexBylawsFile, isBylawsFileIndexed } from '@/lib/rag/index-bylaws-file'
import { fetchAndIndexFile } from '@/lib/rag/fetch-and-index'
import { startRun, trackRun } from '@/lib/rag/reindex-runs'
import { bylawsSyncPause, BylawsSyncPausedError, logSyncSkipped } from '@/lib/rag/sync-pause'

export interface ServerResult {
  server: string
  folder: string
  filesFound: number
  /** False when the file cap stopped the listing: some files were not reached. */
  listingComplete: boolean
  indexed: number
  unchanged: number
  skippedNotExtractable: number
  skippedTooLarge: number
  failed: number
  /** First few failures with their reasons, so an admin can see WHY. */
  failures: Array<{ path: string; reason: string }>
}

/** Gap F10: where bylaws backfills run: 'box' (TRIJYA-3 job) or here (default). */
export function bylawsRunsOnBox(): boolean {
  return (process.env.BYLAWS_BACKFILL_RUNNER ?? '').trim().toLowerCase() === 'box'
}

async function runBackfill(runId: string, organizationId: string): Promise<void> {
  // Heart-beats while the job runs; cancelled() turns true if this run was
  // taken over as interrupted (see lib/rag/reindex-runs.ts), and then we stop.
  const run = trackRun('bylaws', runId, organizationId)
  try {
    const servers = await nasServers()
    const results: ServerResult[] = []

    for (const s of servers) {
      const folder = await findBylawsFolder(s.label)
      if (!folder) continue

      const { files, complete } = await listFilesRecursiveWithStatus(s.label, folder)
      const result: ServerResult = {
        server: s.label, folder, filesFound: files.length, listingComplete: complete,
        indexed: 0, unchanged: 0, skippedNotExtractable: 0, skippedTooLarge: 0, failed: 0, failures: [],
      }
      const noteFailure = (path: string, reason: string) => {
        result.failed++
        if (result.failures.length < 20) result.failures.push({ path, reason })
      }

      for (const file of files) {
        if (run.cancelled()) { run.stop(); return }
        const name = file.path.split('/').filter(Boolean).pop() || file.path
        if (!isExtractable(name)) {
          result.skippedNotExtractable++
          continue
        }
        // fetchAndIndexFile decides from the LISTED size, before downloading
        // (the old route downloaded every file in full — a 245 MB PDF on a
        // 512 MB instance — and then cut it at 8 MB, which corrupts a PDF
        // beyond parsing), and for an oversized PDF asks the connector (on
        // TRIJYA-3, not memory-constrained like Render) to extract the text
        // itself, OCR-ing scanned pages, instead of giving up outright.
        // Every bylaws PDF goes to the connector first: many are scans, and
        // only the connector OCRs a scan whose own text layer is bad.
        const outcome = await fetchAndIndexFile({
          organizationId, server: s.label, path: file.path, size: file.size, indexer: indexBylawsFile,
          connectorFirst: true, isIndexed: () => isBylawsFileIndexed(organizationId, s.label, file.path),
        })
        if (outcome.status === 'indexed') result.indexed++
        else if (outcome.status === 'unchanged') result.unchanged++
        else if (outcome.status === 'skipped' && 'tooLarge' in outcome) {
          result.skippedTooLarge++
          if (result.failures.length < 20) result.failures.push({ path: file.path, reason: outcome.reason })
        } else if (outcome.status === 'skipped') result.skippedNotExtractable++
        else noteFailure(file.path, outcome.reason)
      }
      results.push(result)

      // Persist after each server so a mid-run poll sees real progress
      // instead of nothing until the whole backfill finishes.
      await run.progress(results)
    }

    await run.finish('DONE', { results })
  } catch (error) {
    console.error('[bylaws-reindex]', error)
    await run.finish('FAILED', { error: error instanceof Error ? error.message : 'backfill failed' })
  }
}

/**
 * Start a backfill in the background, or return the one already running.
 * Call inside the organisation's context (a request, or runWithOrg for a
 * cron): NAS access is checked against it while the run works.
 */
export async function startBylawsBackfill(organizationId: string): Promise<{ runId: string; started: boolean; startedAt: Date }> {
  // S1.08 / waiver M-15: second line behind the routes; nothing (DB, NAS, box) is touched while paused.
  const pause = bylawsSyncPause()
  if (pause.paused) {
    logSyncSkipped('startBylawsBackfill', pause.reason!)
    throw new BylawsSyncPausedError(pause.reason!)
  }
  // Gap F10: with BYLAWS_BACKFILL_RUNNER=box the work runs on TRIJYA-3 as a
  // checkpointed job (scripts/nas-connector/bylaws_job.py) that a Render
  // restart cannot kill; this process only asks for it. Run ids are then the
  // box's; GET /api/nas/bylaws/reindex reads them from the box too.
  if (bylawsRunsOnBox()) {
    const job = await nasStartBylawsJob()
    return { runId: job.runId, started: job.started === true, startedAt: new Date(job.requestedAt ?? Date.now()) }
  }
  // One run at a time per org. A run interrupted by a restart no longer
  // blocks this forever (lib/rag/reindex-runs.ts).
  const { run, started } = await startRun('bylaws', organizationId)
  if (started) void runBackfill(run.id, organizationId)
  return { runId: run.id, started, startedAt: run.startedAt }
}
