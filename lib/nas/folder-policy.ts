/**
 * Folder access policies for the office NAS (gap A4, plan S3.4; the admin
 * folder-policy option of decision D-8, pending). Pure: policies + caller +
 * file in, decision out. Loading and enforcement: lib/nas/folder-access.ts.
 *
 * Semantics:
 *   - A policy applies to its folder and everything under it, on one NAS
 *     (server) or on every NAS (server null). Paths compare case-insensitively
 *     (the NAS is Windows/SMB), on whole folder names: '/HR' covers '/HR/x'
 *     and '/hr/x', never '/HRMS'.
 *   - Deny wins: a caller in any applying policy's deny lists is refused.
 *   - A policy with an allow list restricts its folder. The caller must be
 *     allowed by EVERY applying restricting policy (nested restrictions
 *     intersect, as a share ACL and an NTFS ACL do on Windows).
 *   - No applying restriction: company-wide, as today.
 *   - Identity and financial papers (lib/privacy/sensitive.ts: Aadhaar, PAN,
 *     passport, ITR, Form 16, salary slips, bank statements...), by file or
 *     folder name, anywhere on the NAS: admins, and the owner of the personal
 *     folder they sit in (the closest restricting policy names the caller by
 *     id). Everyone else is refused, with or without folder policies (A4/D-8).
 */
import { isIdentityDocument } from '@/lib/privacy/sensitive'


export interface FolderPolicy {
  id: string
  server: string | null
  pathPrefix: string
  allowRoles: string[]
  allowUserIds: string[]
  denyRoles: string[]
  denyUserIds: string[]
  isActive: boolean
}

export interface Principal {
  userId: string
  /** SUPER_ADMIN | ADMIN | EMPLOYEE */
  role: string
  /** The user's custom role, matched by policy entries 'custom:<id>'. */
  customRoleId?: string | null
}

/** Policy role entries: a base role, or 'custom:<CustomRole id>'. */
export function customRoleKey(id: string): string {
  return `custom:${id}`
}

function inRoles(who: Principal, roles: readonly string[]): boolean {
  return roles.includes(who.role) || (!!who.customRoleId && roles.includes(customRoleKey(who.customRoleId)))
}

export type AccessDecision =
  | { allowed: true; restrictedBy: string[] }
  | { allowed: false; policyId: string; reason: 'denied' | 'not_in_allow_list' | 'identity_document' }

export const ADMIN_ROLE_NAMES: readonly string[] = ['SUPER_ADMIN', 'ADMIN']

export function isAdminPrincipal(who: Principal): boolean {
  return ADMIN_ROLE_NAMES.includes(who.role)
}

/** '/A//b/' and '\\A\\b' become '/a/b'; root is '/'. */
export function normalizePath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.')
  return '/' + parts.join('/').toLowerCase()
}

/** Is `path` the folder `prefix` or inside it (whole folder names only)? */
export function isUnder(path: string, prefix: string): boolean {
  const p = normalizePath(path)
  const f = normalizePath(prefix)
  if (f === '/') return true
  return p === f || p.startsWith(f + '/')
}

export function policyApplies(policy: FolderPolicy, server: string, path: string): boolean {
  if (!policy.isActive) return false
  if (policy.server !== null && policy.server.toLowerCase() !== server.toLowerCase()) return false
  return isUnder(path, policy.pathPrefix)
}

function restricts(policy: FolderPolicy): boolean {
  return policy.allowRoles.length > 0 || policy.allowUserIds.length > 0
}

export interface ShutFolder { server: string | null; folder: string }

/**
 * The folders these policies shut for one person, for a program that has to
 * leave them out itself (the new library on the office server). The same as
 * decideAccess without the identity papers, which that library never holds.
 * Nobody known: everything is shut.
 */
export function shutFolders(policies: readonly FolderPolicy[], who: Principal | null): ShutFolder[] {
  if (!who) return [{ server: null, folder: '/' }]
  const shut = (p: FolderPolicy): boolean =>
    p.denyUserIds.includes(who.userId) || inRoles(who, p.denyRoles) || (restricts(p) && !p.allowUserIds.includes(who.userId) && !inRoles(who, p.allowRoles))
  return policies.filter((p) => p.isActive && shut(p)).map((p) => ({ server: p.server, folder: p.pathPrefix }))
}

export function decideAccess(policies: readonly FolderPolicy[], who: Principal, server: string, path: string): AccessDecision {
  const applying = policies.filter((p) => policyApplies(p, server, path))
  for (const p of applying) {
    if (p.denyUserIds.includes(who.userId) || inRoles(who, p.denyRoles)) {
      return { allowed: false, policyId: p.id, reason: 'denied' }
    }
  }
  const restricting = applying.filter(restricts)
  for (const p of restricting) {
    if (!p.allowUserIds.includes(who.userId) && !inRoles(who, p.allowRoles)) {
      return { allowed: false, policyId: p.id, reason: 'not_in_allow_list' }
    }
  }
  if (!isAdminPrincipal(who) && isIdentityDocument(path)) {
    const closest = [...restricting].sort((a, b) => normalizePath(b.pathPrefix).length - normalizePath(a.pathPrefix).length)[0]
    if (!closest?.allowUserIds.includes(who.userId)) return { allowed: false, policyId: closest?.id ?? '', reason: 'identity_document' }
  }
  return { allowed: true, restrictedBy: restricting.map((p) => p.id) }
}

/**
 * Validate an admin's policy input. Returns the clean value or an error
 * message for the user. Roles must be known; prefixes absolute, no '..'.
 */
export function validatePolicyInput(
  input: Record<string, unknown>,
  knownRoles: readonly string[],
): { ok: true; value: Omit<FolderPolicy, 'id' | 'isActive'> & { note: string | null; isActive: boolean } } | { ok: false; error: string } {
  const rawPrefix = typeof input.pathPrefix === 'string' ? input.pathPrefix.trim().replace(/\\/g, '/') : ''
  if (!rawPrefix.startsWith('/')) return { ok: false, error: 'Folder must start with / (for example /HR).' }
  if (rawPrefix.length > 500) return { ok: false, error: 'Folder path is too long.' }
  if (rawPrefix.split(/[\\/]/).includes('..')) return { ok: false, error: 'Folder path may not contain "..".' }
  const pathPrefix = '/' + rawPrefix.replace(/\\/g, '/').split('/').filter(Boolean).join('/')
  if (pathPrefix === '/') return { ok: false, error: 'A policy on the whole NAS is not allowed; name a folder.' }

  const server = typeof input.server === 'string' && input.server.trim() ? input.server.trim().slice(0, 100) : null
  const list = (k: string): string[] | null => {
    const v = input[k]
    if (v === undefined || v === null) return []
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return null
    return [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))].slice(0, 200)
  }
  const allowRoles = list('allowRoles')
  const allowUserIds = list('allowUserIds')
  const denyRoles = list('denyRoles')
  const denyUserIds = list('denyUserIds')
  if (!allowRoles || !allowUserIds || !denyRoles || !denyUserIds) return { ok: false, error: 'Roles and users must be lists of text.' }
  const unknown = [...allowRoles, ...denyRoles].filter((r) => !knownRoles.includes(r))
  if (unknown.length) return { ok: false, error: `Unknown role: ${unknown.join(', ')}` }
  if (!allowRoles.length && !allowUserIds.length && !denyRoles.length && !denyUserIds.length) {
    return { ok: false, error: 'Add at least one allowed or denied role or user.' }
  }
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 500) : null
  const isActive = input.isActive === undefined ? true : input.isActive === true
  return { ok: true, value: { server, pathPrefix, allowRoles, allowUserIds, denyRoles, denyUserIds, note, isActive } }
}
