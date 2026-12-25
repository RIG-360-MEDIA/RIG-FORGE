/** A yes counts for the account it was given for. Whoever signs in with another one, or changes the parts, is asked again. */
import type { CoworkerDb } from './db'
import type { MicrosoftUse } from './microsoft-keys'
import { NotDoneError } from './tools'

/** For the card: which account it is. Without a name from Microsoft that is said too. */
export const accountOf = (use: MicrosoftUse): string => use.account ?? 'a Microsoft account that Microsoft did not name'

/** `actionId` is there in every run of a tool. Without one (a round of the program itself) nothing is written anyway. */
export async function sameAccount(db: CoworkerDb, w: { orgId: string; actionId?: string }, use: MicrosoftUse): Promise<void> {
  if (!use.since || !w.actionId) return
  const [a] = await db.tx((q) => q<{ createdAt: Date }>(`SELECT "createdAt" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, w.orgId, w.actionId))
  if (a && a.createdAt.getTime() < use.since.getTime()) throw new NotDoneError('account-changed')
}
