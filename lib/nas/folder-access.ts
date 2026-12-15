/**
 * Enforcement of NAS folder access policies (gap A4). Every NAS route and
 * assistant NAS tool asks `folderAccessFor(userId)` and then checks or filters
 * by server + path. tests/unit/folder-access-guards.test.ts makes sure the
 * routes do.
 *
 * - No NasFolderPolicy table (SQL not applied) or no active policy: every
 *   folder company-wide, but identity papers still only for admins (one
 *   cached user read).
 * - Policies are cached per company for 60 s; the user's live role for 30 s.
 * - The policy read fails for another reason: the last good copy is used;
 *   with none, access fails closed (FolderAccessUnavailableError -> 503).
 */
import type { NextResponse } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'

import { decideAccess, isAdminPrincipal, type AccessDecision, type FolderPolicy, type Principal } from './folder-policy'
import type { NasAccessRepo } from './search-access'

const POLICY_TTL_MS = 60_000
const USER_TTL_MS = 30_000

export class FolderAccessUnavailableError extends Error {
  constructor() {
    super('Folder permissions could not be checked')
    this.name = 'FolderAccessUnavailableError'
  }
}

const policyCache = new Map<string, { policies: FolderPolicy[]; until: number }>()
const userCache = new Map<string, { who: Principal | null; until: number }>()

/** Prisma P2021 / Postgres 42P01: the table does not exist. */
export function isMissingTable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; message?: string; meta?: { code?: string } }
  return e.code === 'P2021' || e.meta?.code === '42P01' || /does not exist/i.test(e.message ?? '') && /NasFolderPolicy/.test(e.message ?? '')
}

export async function loadFolderPolicies(orgId = getOrgId()): Promise<FolderPolicy[]> {
  const now = Date.now()
  const hit = policyCache.get(orgId)
  if (hit && hit.until > now) return hit.policies
  try {
    const rows = await prisma.nasFolderPolicy.findMany({
      where: { organizationId: orgId, isActive: true },
      select: { id: true, server: true, pathPrefix: true, allowRoles: true, allowUserIds: true, denyRoles: true, denyUserIds: true, isActive: true },
    })
    policyCache.set(orgId, { policies: rows, until: now + POLICY_TTL_MS })
    return rows
  } catch (err) {
    if (isMissingTable(err)) {
      policyCache.set(orgId, { policies: [], until: now + POLICY_TTL_MS })
      return []
    }
    console.error('[folder-access] policy read failed', err instanceof Error ? err.message.slice(0, 200) : err)
    if (hit) return hit.policies // stale but known
    throw new FolderAccessUnavailableError()
  }
}

/**
 * Uncached reads for the NAS search (lib/nas/search-access.ts, RT-B-06): every
 * call goes to the database, so revocation applies to the next query. The
 * caches above serve the older routes only.
 */
export function prismaNasAccessRepo(): NasAccessRepo {
  return {
    async findUser(userId) {
      return prisma.user.findUnique({ where: { id: userId }, select: { organizationId: true, role: true, customRoleId: true, isActive: true } })
    },
    async findActivePolicies(organizationId) {
      try {
        return await prisma.nasFolderPolicy.findMany({
          where: { organizationId, isActive: true },
          select: { id: true, server: true, pathPrefix: true, allowRoles: true, allowUserIds: true, denyRoles: true, denyUserIds: true, isActive: true },
        })
      } catch (err) {
        if (isMissingTable(err)) return []
        throw err
      }
    },
  }
}

/** Forget cached policies (after an admin edit). */
export function invalidateFolderPolicies(orgId = getOrgId()): void {
  policyCache.delete(orgId)
}

async function principalOf(userId: string): Promise<Principal | null> {
  const now = Date.now()
  const hit = userCache.get(userId)
  if (hit && hit.until > now) return hit.who
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, customRoleId: true, isActive: true } })
  const who = u && u.isActive ? { userId, role: u.role, customRoleId: u.customRoleId } : null
  userCache.set(userId, { who, until: now + USER_TTL_MS })
  if (userCache.size > 5000) userCache.clear()
  return who
}

export interface FolderAccess {
  /** False when no policy applies to anyone: nothing is restricted. */
  readonly restricted: boolean
  decide(server: string, path: string): AccessDecision
  canRead(server: string, path: string): boolean
  /** Keep the items the caller may open. */
  filter<T>(items: readonly T[], serverOf: (t: T) => string, pathOf: (t: T) => string): T[]
}

const OPEN: FolderAccess = {
  restricted: false,
  decide: () => ({ allowed: true, restrictedBy: [] }),
  canRead: () => true,
  filter: (items) => [...items],
}

export function accessFrom(policies: readonly FolderPolicy[], who: Principal | null): FolderAccess {
  if (policies.length === 0 && who && isAdminPrincipal(who)) return OPEN
  const decide = (server: string, path: string): AccessDecision =>
    who ? decideAccess(policies, who, server, path) : { allowed: false, policyId: '', reason: 'denied' }
  return {
    restricted: true,
    decide,
    canRead: (server, path) => decide(server, path).allowed,
    filter: (items, serverOf, pathOf) => items.filter((t) => decide(serverOf(t), pathOf(t)).allowed),
  }
}

/** The caller's view of the NAS under the current company's policies. */
export async function folderAccessFor(userId: string): Promise<FolderAccess> {
  const policies = await loadFolderPolicies()
  return accessFrom(policies, await principalOf(userId))
}

/** The message shown when a file or folder is refused. */
export const FOLDER_DENIED_MESSAGE = 'You do not have access to this folder. Ask an admin if you need it.'

/** Join a listed entry's name onto its folder: '/a' + 'b' -> '/a/b'. */
export function joinNasPath(folder: string, name: string): string {
  return `${folder.replace(/\/+$/, '')}/${name}`
}

/**
 * For routes: the caller's FolderAccess, or a 503 response when permissions
 * cannot be checked (fails closed).
 */
export async function folderAccessOrError(userId: string): Promise<FolderAccess | NextResponse> {
  try {
    return await folderAccessFor(userId)
  } catch (err) {
    if (err instanceof FolderAccessUnavailableError) {
      return errorResponse('File permissions could not be checked just now. Try again in a moment.', 503)
    }
    throw err
  }
}
