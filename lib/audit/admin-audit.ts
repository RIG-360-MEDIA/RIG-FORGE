/**
 * Admin audit log (feature 12): who changed what, when, from what to what.
 *
 * Covers the admin actions that left no record before: base and custom role
 * changes, deactivation, password resets, new accounts, onboarding approval
 * and rejection, custom role edits, and DPDP erasures. Registry, rules,
 * folder-policy, payment and assistant actions already keep their own
 * history tables; the audit timeline (lib/audit/timeline.ts) reads those too.
 *
 * The table is append-only: a database trigger refuses UPDATE and DELETE
 * (prisma/manual/2026-12-09-admin-audit.sql), so a record cannot be edited
 * away through the app (OWASP Logging Cheat Sheet: protect logs from
 * tampering). Secrets are never stored: redact() drops password, token and
 * key fields before writing.
 *
 * Writing never throws: a failed audit write is logged and counted, and the
 * admin action itself has already succeeded.
 */
import { prisma } from '@/lib/db'

export type AdminAction =
  | 'user.base_role_change'
  | 'user.custom_role_assign'
  | 'user.custom_role_clear'
  | 'user.deactivate'
  | 'user.password_reset'
  | 'user.create'
  | 'onboarding.approve'
  | 'onboarding.reject'
  | 'role.create'
  | 'role.update'
  | 'role.delete'
  | 'privacy.erase'

export interface AdminAuditEntry {
  actorId: string
  action: AdminAction
  targetType: 'user' | 'role' | 'person'
  targetId: string | null
  /** One line in words, e.g. "Asha Rao: EMPLOYEE to ADMIN". */
  summary: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

const SECRET_KEY = /pass(word)?|secret|token|key|otp|code|hash|cookie|session/i

/** A copy with secret-looking fields removed, at any depth. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[deep]'
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1))
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)
    }
    return out
  }
  if (typeof value === 'string' && value.length > 500) return value.slice(0, 500) + '…'
  return value
}

/** Field-level differences between before and after: [field, was, now]. */
export function diffFields(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined): Array<[string, unknown, unknown]> {
  const b = before ?? {}
  const a = after ?? {}
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()
  return keys.filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k])).map((k) => [k, b[k], a[k]])
}

let failures = 0
export function auditWriteFailures(): number { return failures }

export async function recordAdminAction(e: AdminAuditEntry): Promise<void> {
  try {
    await prisma.adminAuditLog.create({
      data: {
        actorId: e.actorId,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        summary: e.summary.slice(0, 500),
        before: (e.before ? redact(e.before) : undefined) as object | undefined,
        after: (e.after ? redact(e.after) : undefined) as object | undefined,
      },
    })
  } catch (err) {
    failures++
    console.error('[admin-audit] write failed', e.action, e.targetId, (err as Error).message)
  }
}
