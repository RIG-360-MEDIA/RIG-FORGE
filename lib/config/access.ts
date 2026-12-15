/**
 * Who may read GET /api/config-status (plan 03 I-09): an admin session, the
 * eval account (OWN-19), or the deploy workflow presenting CRON_SECRET in the
 * x-cron-secret header (rollback check, PR #29). The eval account is the user
 * id in EVAL_ACCOUNT_USER_ID; unset, only admins may read. Role and active
 * state come from the database on every call (lib/authz.ts authenticateActive).
 * The secret is accepted in the header only, never in the query string.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

import type { ActiveCaller } from '@/lib/authz'
import { isAdminRole } from '@/lib/roles'

export type AccessDecision = { ok: true; as: 'admin' | 'eval' | 'cron' } | { ok: false; status: 401 | 403; message: string }

const digest = (s: string) => createHash('sha256').update(s).digest()

function cronSecretOk(header: string | null | undefined, env: Record<string, string | undefined>): boolean {
  const expected = env.CRON_SECRET
  if (!expected || expected.length < 8 || !header) return false
  return timingSafeEqual(digest(header), digest(expected))
}

export function configStatusAccess(
  caller: ActiveCaller | null,
  env: Record<string, string | undefined> = process.env,
  cronHeader?: string | null,
): AccessDecision {
  if (cronSecretOk(cronHeader, env)) return { ok: true, as: 'cron' }
  if (!caller) return { ok: false, status: 401, message: 'Authentication required' }
  if (isAdminRole(caller.role)) return { ok: true, as: 'admin' }
  const evalId = env.EVAL_ACCOUNT_USER_ID?.trim()
  if (evalId && caller.userId === evalId) return { ok: true, as: 'eval' }
  return { ok: false, status: 403, message: 'Admin access required' }
}
