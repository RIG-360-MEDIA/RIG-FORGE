import { type NextRequest, type NextResponse } from 'next/server'

import judgedFile from '@/config/judged-hashes.json'
import { errorResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { FLAG_DEFINITIONS } from '@/lib/config/flags'
import { handleOverrideGet, handleOverridePost, type OverrideDeps, type ResultingHash } from '@/lib/config/override-handler'
import { overrideCache, prismaOverrideStore } from '@/lib/config/override-store'
import { fetchJson, lastSeenStore } from '@/lib/config/remote'
import { buildConfigStatus, type JudgedPair } from '@/lib/config/status'
import { raiseAlert } from '@/lib/ops/alert'

export const dynamic = 'force-dynamic'

// Runtime kill-switch (plan ST0.02.06). POST { set: { NAME: value|null }, reason }
// or { preset: "B0", reason }; GET shows the current overrides. Admin only;
// off unless FORGE_KILL_SWITCH=1. The resulting override set is allowed only
// if (code_tree_hash, resulting config_hash) is a judged pair; B0 always is.

const judgedPairs: JudgedPair[] = Array.isArray(judgedFile.pairs) ? (judgedFile.pairs as JudgedPair[]) : []

/** config_hash of the configuration with these overrides; services from live or last-seen /version (RT4-11). */
async function resultingHash(overrides: Record<string, string>): Promise<ResultingHash> {
  const s = await buildConfigStatus({
    env: process.env, now: Date.now, fetchJson, store: lastSeenStore, judgedPairs, overrides,
    dataHash: async () => ({ value: 'unknown', reason: 'not needed for config_hash' }),
    build: { codeTreeHash: process.env.FORGE_CODE_TREE_HASH || null, closureFiles: null, builtFrom: null },
  })
  const services = Object.fromEntries(Object.entries(s.services).map(([k, o]) => [k, o.status === 'ok'
    ? { status: 'live' as const }
    : { status: o.lastSeen ? ('last-seen' as const) : ('never-seen' as const), ageSeconds: o.lastSeen?.ageSeconds ?? null }]))
  return { configHash: s.configHash.lastKnown, services }
}

function deps(): OverrideDeps {
  return {
    env: process.env, now: Date.now, authenticate: authenticateActive,
    store: prismaOverrideStore, cache: overrideCache, definitions: FLAG_DEFINITIONS, judgedPairs,
    codeTreeHash: process.env.FORGE_CODE_TREE_HASH || null,
    resultingHash,
    alert: (a) => raiseAlert(a.allowed ? 'Forge kill-switch override applied' : 'Forge kill-switch override REFUSED', { ...a }),
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await handleOverrideGet(request, deps())
  } catch (error) {
    console.error('[GET /api/admin/flags/override]', error instanceof Error ? error.message : 'error')
    return errorResponse('Could not read the overrides', 500)
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await handleOverridePost(request, deps())
  } catch (error) {
    console.error('[POST /api/admin/flags/override]', error instanceof Error ? error.message : 'error')
    return errorResponse('Could not apply the override', 500)
  }
}
