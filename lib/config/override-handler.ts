/**
 * GET/POST /api/admin/flags/override (plan ST0.02.06). Pure apart from the
 * injected deps so tests drive it without a database or network.
 *
 * POST { set: { NAME: value | null }, reason }  changes the override set
 * POST { preset: "B0", reason }                 every quality flag off (always allowed)
 * GET                                           current overrides and the loader state
 *
 * Admin only (live role). Every attempt, allowed or refused, writes an audit
 * row and raises an alert. Turning a flag back on goes through the normal
 * flags-file PR and switch window; this route is for rollback.
 */
import type { NextRequest, NextResponse } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import type { ActiveCaller } from '@/lib/authz'
import { isAdminRole } from '@/lib/roles'

import type { FlagDefinition } from './flags'
import { b0Preset, decide, parseOverrideRequest, resultingOverrides } from './kill-switch'
import { killSwitchEnabled, type OverrideAuditEntry, type OverrideCache, type OverrideStore } from './overrides'
import type { JudgedPair } from './status'

export type ServiceAge = { status: 'live' } | { status: 'last-seen' | 'never-seen'; ageSeconds: number | null }

/** The resulting config_hash of an override set; services from live or last-seen /version values (RT4-11). */
export interface ResultingHash {
  configHash: string | null
  services: Record<string, ServiceAge>
}

export interface KillSwitchAlert { kind: 'kill-switch'; allowed: boolean; by: string; reason: string; preset: string | null; changed: string[]; refusal: string | null; configHash: string | null }

export interface OverrideDeps {
  env: Record<string, string | undefined>
  now: () => number
  authenticate: (request: NextRequest) => Promise<ActiveCaller | null>
  store: OverrideStore
  cache: OverrideCache
  definitions: Readonly<Record<string, FlagDefinition>>
  judgedPairs: readonly JudgedPair[]
  codeTreeHash: string | null
  resultingHash: (overrides: Record<string, string>) => Promise<ResultingHash>
  alert: (a: KillSwitchAlert) => Promise<void>
}

const NOT_ENABLED = 'The kill-switch is not enabled on this server (FORGE_KILL_SWITCH=1 after prisma/manual/2026-12-15-flag-override.sql).'

async function admin(request: NextRequest, deps: OverrideDeps): Promise<ActiveCaller | NextResponse> {
  const caller = await deps.authenticate(request)
  if (!caller) return errorResponse('Authentication required', 401)
  if (!isAdminRole(caller.role)) return errorResponse('Admin access required', 403)
  return caller
}

export async function handleOverrideGet(request: NextRequest, deps: OverrideDeps): Promise<NextResponse> {
  const caller = await admin(request, deps)
  if (caller instanceof Response) return caller
  if (!killSwitchEnabled(deps.env)) return errorResponse(NOT_ENABLED, 503)
  const rows = await deps.store.list()
  return successResponse({ overrides: rows, loader: deps.cache.status(), presets: { B0: b0Preset(deps.definitions) } })
}

function changedNames(before: Record<string, string>, after: Record<string, string>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]).sort()
}

export async function handleOverridePost(request: NextRequest, deps: OverrideDeps): Promise<NextResponse> {
  const caller = await admin(request, deps)
  if (caller instanceof Response) return caller
  if (!killSwitchEnabled(deps.env)) return errorResponse(NOT_ENABLED, 503)
  let body: unknown
  try { body = await request.json() } catch { return errorResponse('Invalid JSON', 400) }
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const parsed = parseOverrideRequest(body, deps.definitions)
  if (!parsed.ok) return errorResponse(parsed.error, 400)
  const req = parsed.value

  const before = Object.fromEntries((await deps.store.list()).map((r) => [r.name, r.value]))
  const after = resultingOverrides(before, req, deps.definitions)
  const hash = await deps.resultingHash(after)
  const d = decide(req, deps.codeTreeHash, hash.configHash, deps.judgedPairs)
  const audit: OverrideAuditEntry = {
    action: d.allowed ? (req.preset ? 'preset' : 'set') : 'refused',
    setBy: caller.userId, reason: req.reason, preset: req.preset,
    before, after, allowed: d.allowed, refusal: d.refusal,
    codeTreeHash: deps.codeTreeHash, configHash: d.configHash, services: hash.services,
  }
  if (d.allowed) {
    await deps.store.replace(after, { setBy: caller.userId, reason: req.reason, at: new Date(deps.now()) }, audit)
    deps.cache.invalidate()
  } else {
    await deps.store.audit(audit)
  }
  await deps.alert({ kind: 'kill-switch', allowed: d.allowed, by: caller.userId, reason: req.reason, preset: req.preset, changed: changedNames(before, after), refusal: d.refusal, configHash: d.configHash })
    .catch((err: unknown) => console.error('[flag-override] alert failed:', err instanceof Error ? err.message : 'error'))
  if (!d.allowed) return errorResponse(d.refusal as string, 409)
  return successResponse({ overrides: after, configHash: d.configHash, codeTreeHash: deps.codeTreeHash, services: hash.services, effectWithinSeconds: 60 })
}
