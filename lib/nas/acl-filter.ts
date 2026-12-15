/**
 * NAS search access filter (plan P6 ST6.06.03): folder policies applied INSIDE
 * the vector search, not after it, and fail closed.
 *
 * Every point of a v2 NAS collection carries `acl_folders`: the folder keys of
 * each path it stands for ("<server>|/a", "<server>|/a/b", and "*|..." for
 * policies that name no server; scripts/nas-connector/nas_projection.py
 * folder_keys, same cases in tests/unit/nas-acl-filter.test.ts). For a user,
 * every active policy that would refuse them (a deny entry, or an allow list
 * they are not on) becomes one denied key, and the search runs with
 *   must_not: acl_folders is empty      (a point without keys is never returned)
 *   must_not: acl_folders any [denied]  (exactly decideAccess, folder by folder)
 * Keys say WHERE a file is, not who may read it, so a policy edit applies at the
 * next query with no re-index. The NAS search reads the user and the policies
 * fresh on every query (lib/nas/search-access.ts, RT-B-06), so a revocation
 * applies to the very next query.
 *
 * Identity documents are kept out of the index at build time (quarantine) and
 * are refused again by the post-check in hybrid-search.ts (decideAccess).
 * Nothing calls this until NAS_RETRIEVAL_V2 is switched on.
 */
import { customRoleKey, normalizePath, type FolderPolicy, type Principal } from './folder-policy'

export const ACL_FIELD = 'acl_folders'

export type QdrantCondition =
  | { key: string; match: { value: string } | { any: string[] } }
  | { is_empty: { key: string } }

export interface QdrantFilter {
  must: QdrantCondition[]
  must_not: QdrantCondition[]
}

/** Folder keys of one file (every ancestor folder and the file itself). */
export function folderKeys(server: string, path: string): string[] {
  const parts = path.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.')
  const s = server.toLowerCase()
  const out: string[] = []
  for (let i = 0; i <= parts.length; i++) {
    const folder = i === 0 ? '/' : '/' + parts.slice(0, i).join('/').toLowerCase()
    out.push(`*|${folder}`, `${s}|${folder}`)
  }
  return out
}

/** The key a policy's folder has in `acl_folders`. */
export function policyKey(policy: Pick<FolderPolicy, 'server' | 'pathPrefix'>): string {
  return `${policy.server ? policy.server.toLowerCase() : '*'}|${normalizePath(policy.pathPrefix)}`
}

function inRoles(who: Principal, roles: readonly string[]): boolean {
  return roles.includes(who.role) || (!!who.customRoleId && roles.includes(customRoleKey(who.customRoleId)))
}

/** Would this one policy refuse `who` (folder-policy.ts decideAccess rules)? */
export function policyRefuses(policy: FolderPolicy, who: Principal): boolean {
  if (!policy.isActive) return false
  if (policy.denyUserIds.includes(who.userId) || inRoles(who, policy.denyRoles)) return true
  const restricts = policy.allowRoles.length > 0 || policy.allowUserIds.length > 0
  return restricts && !policy.allowUserIds.includes(who.userId) && !inRoles(who, policy.allowRoles)
}

/** Folder keys the user may not read (sorted, unique). */
export function deniedFolderKeys(policies: readonly FolderPolicy[], who: Principal): string[] {
  return [...new Set(policies.filter((p) => policyRefuses(p, who)).map(policyKey))].sort()
}

/**
 * The Qdrant filter for one user's NAS search, or null when there is no
 * principal (unknown, deactivated or signed-out user): the caller then
 * returns nothing.
 */
export function nasAclFilter(organizationId: string, policies: readonly FolderPolicy[], who: Principal | null): QdrantFilter | null {
  if (!who || !organizationId) return null
  const denied = deniedFolderKeys(policies, who)
  return {
    must: [{ key: 'organizationId', match: { value: organizationId } }],
    must_not: [
      { is_empty: { key: ACL_FIELD } },
      ...(denied.length ? [{ key: ACL_FIELD, match: { any: denied } }] : []),
    ],
  }
}

/** Does one Qdrant condition hold for a payload (Qdrant semantics: a match on a list field holds if any element matches; is_empty holds for missing, null or []). */
function conditionHolds(c: QdrantCondition, payload: Readonly<Record<string, unknown>>): boolean {
  if ('is_empty' in c) {
    const v = payload[c.is_empty.key]
    return v === undefined || v === null || (Array.isArray(v) && v.length === 0)
  }
  const v = payload[c.key]
  const values: unknown[] = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]
  return 'value' in c.match ? values.includes(c.match.value) : c.match.any.some((k) => values.includes(k))
}

/**
 * What the filter lets through for one point payload, evaluated exactly as
 * Qdrant does: every `must` holds (the company clause included, RT-B-05) and no
 * `must_not` holds. Used by the tests and by the post-check in hybrid-search.ts.
 * Fails closed: no filter, no payload, or a filter without a company clause.
 */
export function filterAllows(filter: QdrantFilter | null, payload: Readonly<Record<string, unknown>> | null | undefined): boolean {
  if (!filter || !payload || filter.must.length === 0) return false
  return filter.must.every((c) => conditionHolds(c, payload)) && !filter.must_not.some((c) => conditionHolds(c, payload))
}
