/**
 * Who may read GET /api/config-status (plan 03 I-09, ST0.02.05 WHAT): an admin
 * session or the eval account (OWN-19). Nothing else: there is no shared-secret
 * caller (driver decision 2026-12-15; probes and the monitor read as the eval
 * account). The eval account is the user id in EVAL_ACCOUNT_USER_ID; unset,
 * only admins may read. Role and active state come from the database on every
 * call (lib/authz.ts authenticateActive).
 */
import type { ActiveCaller } from '@/lib/authz'
import { isAdminRole } from '@/lib/roles'

export type AccessDecision = { ok: true; as: 'admin' | 'eval' } | { ok: false; status: 401 | 403; message: string }

export function configStatusAccess(
  caller: ActiveCaller | null,
  env: Record<string, string | undefined> = process.env,
): AccessDecision {
  if (!caller) return { ok: false, status: 401, message: 'Authentication required' }
  if (isAdminRole(caller.role)) return { ok: true, as: 'admin' }
  const evalId = env.EVAL_ACCOUNT_USER_ID?.trim()
  if (evalId && caller.userId === evalId) return { ok: true, as: 'eval' }
  return { ok: false, status: 403, message: 'Admin access required' }
}
