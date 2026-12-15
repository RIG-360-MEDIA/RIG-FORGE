/**
 * Who is asking, and under which folder policies, for ONE NAS search (plan P6
 * ST6.06.03; red team RT-B-06). Read fresh on every query: no cache, so a
 * revocation (policy edit from any instance or script, role or custom-role
 * change, deactivation) applies to the very next query. NAS-PERM's
 * "just-revoked" principal must see 0 leaks (05 M-NAS-02, TH-12 HARD); a cache
 * of any lifetime fails that by construction.
 *
 * The cost is two indexed reads per NAS search (User by primary key, active
 * NasFolderPolicy rows of one company). A failed read fails closed: there is no
 * stale "last good copy" here, unlike the cached loader in folder-access.ts.
 *
 * Storage sits behind NasAccessRepo so tests run without a database; the
 * Prisma version is prismaNasAccessRepo() in folder-access.ts.
 */
import type { FolderPolicy, Principal } from './folder-policy'

export interface NasUserRow {
  organizationId: string
  role: string
  customRoleId: string | null
  isActive: boolean
}

export interface NasAccessRepo {
  /** The user row, or null when there is none. Must not be served from a cache. */
  findUser(userId: string): Promise<NasUserRow | null>
  /** Active folder policies of one company. Must not be served from a cache. */
  findActivePolicies(organizationId: string): Promise<FolderPolicy[]>
}

export interface NasSearchAccess {
  /** Null: unknown or deactivated user, or a user of another company. */
  principal: Principal | null
  policies: FolderPolicy[]
}

/** Read the caller and the policies for one search. Throws when either read fails. */
export async function readNasSearchAccess(repo: NasAccessRepo, userId: string, organizationId: string): Promise<NasSearchAccess> {
  if (!userId || !organizationId) return { principal: null, policies: [] }
  const [user, policies] = await Promise.all([repo.findUser(userId), repo.findActivePolicies(organizationId)])
  const principal: Principal | null = user && user.isActive && user.organizationId === organizationId
    ? { userId, role: user.role, customRoleId: user.customRoleId, organizationId: user.organizationId }
    : null
  return { principal, policies: policies.filter((p) => p.isActive) }
}
