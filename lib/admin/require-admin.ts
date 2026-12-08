/**
 * Admin-only gate for the knowledge admin routes (registry, rules, feedback
 * review, folder policies, privacy). Live role from the database on every
 * call (lib/authz.ts authenticateActive), so a demoted admin loses access at
 * once. Returns the caller or the error response to send.
 */
import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, isJsonObject } from '@/lib/api-helpers'
import { isAdminRole } from '@/lib/auth'
import { authenticateActive, type ActiveCaller } from '@/lib/authz'

export async function requireAdmin(request: NextRequest): Promise<ActiveCaller | NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  if (!isAdminRole(caller.role)) return errorResponse('Admin access required', 403)
  return caller
}

/** The JSON object body, or an error response. */
export async function jsonBody(request: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return errorResponse('Invalid JSON', 400)
  }
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  return body
}

/** Prisma / Postgres "table does not exist": the manual SQL is not applied yet. */
export function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; meta?: { code?: string }; message?: string }
  return e.code === 'P2021' || e.meta?.code === '42P01' || /relation .* does not exist/i.test(e.message ?? '')
}

/** A message for a database error raised by a trigger or check (shown to the admin as is). */
export function databaseMessage(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  // Raw query errors carry Postgres' text after 'Message: `...`' or 'ERROR: ...'.
  const m = /Message: `([^`]+)`/.exec(msg) ?? /ERROR:\s*([^\n]+)/.exec(msg) ?? /violates check constraint "([^"]+)"/.exec(msg)
  if (m) return m[1]!.trim()
  return null
}
