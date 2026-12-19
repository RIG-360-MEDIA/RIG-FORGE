import { NextResponse, type NextRequest } from 'next/server'

import judgedFile from '@/config/judged-hashes.json'
import { errorResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { configStatusAccess } from '@/lib/config/access'
import { deployHashFields } from '@/lib/config/deploy-fields'
import { cachedDataHash, computeDataHash, type ReadQuery } from '@/lib/config/data-hash'
import { overrideCache } from '@/lib/config/override-store'
import { runtimeFlagReads } from '@/lib/config/overrides'
import { fetchJson, lastSeenStore } from '@/lib/config/remote'
import { buildConfigStatus, type JudgedPair } from '@/lib/config/status'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

// GET /api/config-status (plan 03 I-09, ST0.02.05): the served commit, the
// four hashes (code_tree_hash, config_hash, services_hash, data_hash),
// whitelisted non-secret flags with their source, the provider chain, alias
// targets read live from Qdrant and each box service's /version. Names and
// hashes only, never a key, token or URL. Admin session or the eval account only
// (no shared-secret caller, driver decision 2026-12-15). config_hash and code_tree_hash
// also appear at the top level for scripts/ops/deploy-gate.mjs.

const dataHash = cachedDataHash(() =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    const query: ReadQuery = (sql, ...params) => tx.$queryRawUnsafe(sql, ...params)
    return computeDataHash(query)
  }, { timeout: 15_000 }),
)

const judgedPairs: JudgedPair[] = Array.isArray(judgedFile.pairs) ? (judgedFile.pairs as JudgedPair[]) : []

export async function GET(request: NextRequest): Promise<NextResponse> {
  const access = configStatusAccess(await authenticateActive(request))
  if (!access.ok) return errorResponse(access.message, access.status)
  try {
    const status = await buildConfigStatus({
      env: process.env,
      now: Date.now,
      fetchJson,
      store: lastSeenStore,
      dataHash,
      judgedPairs,
      // Kill-switch overrides (ST0.02.06): {} unless FORGE_KILL_SWITCH=1; re-read at most every 60 s.
      overrides: await overrideCache.get(Date.now()),
      build: {
        // Baked at build time by next.config.mjs from scripts/ops/code-tree-hash.mjs.
        codeTreeHash: process.env.FORGE_CODE_TREE_HASH || null,
        closureFiles: Number(process.env.FORGE_CODE_TREE_FILES) || null,
        builtFrom: process.env.FORGE_CODE_TREE_COMMIT || null,
      },
    })
    // S1.08: what THIS process's answer path last read for each flag and from where
    // (override / env / flags.json): shows in production that answers see the kill-switch.
    const res = NextResponse.json({ data: { ...status, flagReads: runtimeFlagReads() }, error: null, ...deployHashFields(status) })
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (error) {
    console.error('[GET /api/config-status]', error instanceof Error ? error.message : 'error')
    return errorResponse('Could not build the config status', 500)
  }
}
