/** Is the big stop on for this coworker? Asked before a job starts or is taken up again, so the person hears it at once. */
import type { Query } from './db'

export async function isOff(q: Query, orgId: string, coworkerId: string): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND ("scope" = 'all' OR ("scope" = 'coworker' AND "target" = $2)) LIMIT 1`, orgId, coworkerId)).length > 0
}
