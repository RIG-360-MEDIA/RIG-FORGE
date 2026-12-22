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
