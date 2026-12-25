import type { Query } from './db'

/** This person is switched off here: they left, or an admin did it. A piece of SQL for a row that names the firm and the person. */
export const PERSON_OFF = (org: string, person: string): string => `EXISTS (SELECT 1 FROM "CoworkerSwitch" w WHERE w."organizationId" IN (${org}, '*') AND w."scope" = 'person' AND w."target" = ${person})`

/** Is the big stop on for this coworker, or for this person? Asked before a job starts or is taken up again, so the person hears it at once. */
export async function isOff(q: Query, orgId: string, coworkerId: string, userId: string | null = null): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND ("scope" = 'all' OR ("scope" = 'coworker' AND "target" = $2) OR ("scope" = 'person' AND "target" = $3)) LIMIT 1`, orgId, coworkerId, userId)).length > 0
}
