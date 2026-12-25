/** A yes counts for the account it was given for. Whoever signs in with another one, or changes the parts, is asked again. */
import type { CoworkerDb } from './db'
import type { MicrosoftUse } from './microsoft-keys'
import type { MicrosoftPart } from './microsoft-parts'
import { NotDoneError, type CardNote } from './tools'

/** For the card: which account it is. Without a name from Microsoft that is said too. */
export const accountOf = (use: MicrosoftUse, part: MicrosoftPart): string => `${PART[part]} of ${use.account ?? 'a Microsoft account that Microsoft did not name'}`
const PART: Readonly<Record<MicrosoftPart, string>> = { mail: 'Outlook mail', calendar: 'Outlook calendar', files: 'OneDrive and SharePoint' }
/** Every card that writes says this, and the yes counts for no other account. */
export const accountNote = (account: string): CardNote => ({ kind: 'info', text: `${ACCOUNT}${account}.` })
const ACCOUNT = 'Account: '

/** `actionId` is there in every run of a tool. Without one (a round of the program itself) nothing is written anyway. */
export async function sameAccount(db: CoworkerDb, w: { orgId: string; actionId?: string }, use: MicrosoftUse, account: string): Promise<void> {
  if (!w.actionId) return
  const [a] = await db.tx((q) => q<{ createdAt: Date; notes: CardNote[] | null }>(`SELECT "createdAt", "notes" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, w.orgId, w.actionId))
  if (!a) return
  if (use.since && a.createdAt.getTime() < use.since.getTime()) throw new NotDoneError('account-changed')
  // A sign-in may finish while the card is being made. Then the time says nothing, but the card names the account before it.
  const said = a.notes?.find((n) => n.text.startsWith(ACCOUNT))?.text
  if (said && said !== accountNote(account).text && !said.startsWith(`${ACCOUNT}${account} of `)) throw new NotDoneError('account-changed')
}
