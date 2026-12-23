/** Who may use coworkers here. */
import type { Query } from './db'

/**
 * Forge's own answer to "may this person still use coworkers?": an active staff member, of a firm that has it
 * turned on. The same rule the page uses, asked again before every step, so a leaver's jobs stop.
 */
export function staffOf(orgIds: readonly string[]) {
  return async (q: Query, orgId: string, userId: string): Promise<boolean> => {
    if (!orgIds.includes(orgId)) return false
    const rows = await q(
      `SELECT 1 AS x FROM "User" u LEFT JOIN "CustomRole" r ON r."id" = u."customRoleId"
       WHERE u."id" = $1 AND u."organizationId" = $2 AND u."isActive" AND NOT u."isOnboarding" AND NOT u."mustChangePassword" AND r."isExternal" IS NOT TRUE`,
      userId, orgId,
    )
    return rows.length === 1
  }
}

/** Forge's own admins, asked fresh each time: someone who was one this morning may not be one now. */
export const isAdmin = async (q: Query, who: { orgId: string; userId: string }): Promise<boolean> =>
  (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $2 AND "organizationId" = $1 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.orgId, who.userId)).length === 1
