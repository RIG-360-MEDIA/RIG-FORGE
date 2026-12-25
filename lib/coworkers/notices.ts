/** When the bell in Forge rings for this person: for everything, only when they are needed, or never. */
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'

export const NOTICES = ['all', 'needed', 'none'] as const
export type Notices = (typeof NOTICES)[number]

export async function noticesOf(q: Query, orgId: string, userId: string): Promise<Notices> {
  const [p] = await q<{ notices: Notices }>(`SELECT "notices" FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2`, orgId, userId)
  return p?.notices ?? 'all'
}
export async function setNotices(db: CoworkerDb, who: Person, notices: Notices): Promise<void> {
  await db.tx((q) => q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","notices") VALUES ($1,$2,$3) ON CONFLICT ("organizationId","userId") DO UPDATE SET "notices" = $3`, who.orgId, who.userId, notices))
}
