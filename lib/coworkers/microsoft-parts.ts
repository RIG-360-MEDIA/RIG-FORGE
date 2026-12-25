/** The three parts of Microsoft 365 a person can turn on, and which rights each one needs. Nothing here opens a connection. */
export const PARTS = ['files', 'mail', 'calendar'] as const
export type MicrosoftPart = (typeof PARTS)[number]
export const PART_NAMES: Readonly<Record<MicrosoftPart, string>> = { files: 'files in OneDrive and SharePoint', mail: 'Outlook mail', calendar: 'Outlook calendar' }

/** Work and school accounts of any firm, no private ones: learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow */
export const LOGIN = 'https://login.microsoftonline.com/organizations/oauth2/v2.0'
export const RETURN_PATH = '/api/coworkers/microsoft/signed-in'

/**
 * None of these needs an admin of the Microsoft side, though a firm may ask for one: learn.microsoft.com/graph/permissions-reference
 * The time zone and the names of the person's labels stand in the mailbox settings, so calendar and mail need to read those.
 */
const RIGHTS: Readonly<Record<MicrosoftPart, readonly string[]>> = {
  files: ['Files.ReadWrite.All', 'Sites.Read.All'],
  mail: ['Mail.ReadWrite', 'Mail.Send', 'MailboxSettings.Read'],
  calendar: ['Calendars.ReadWrite', 'MailboxSettings.Read'],
}
const ALWAYS = ['offline_access', 'User.Read']

export const inOrder = (parts: readonly string[]): MicrosoftPart[] => PARTS.filter((p) => parts.includes(p))
export const scopeOf = (parts: readonly MicrosoftPart[]): string => [...new Set([...ALWAYS, ...inOrder(parts).flatMap((p) => RIGHTS[p])])].join(' ')
/** The rights that came back, with or without the address of the service in front. A part counts only when all of its rights are there. */
export function grantedParts(scope: string): MicrosoftPart[] {
  const has = new Set(scope.split(/\s+/).map((s) => s.slice(s.lastIndexOf('/') + 1).toLowerCase()))
  return PARTS.filter((p) => RIGHTS[p].every((r) => has.has(r.toLowerCase())))
}
/** Said on the page. The reasons a step can end with are also in words.ts (for the coworker) and record-words.ts (for the record). */
export const MICROSOFT_WORDS: Readonly<Record<string, string>> = {
  'microsoft-not-set-up': 'Microsoft is not set up yet. RIG has to register Forge at Microsoft once. Until then nobody can sign in.',
  'microsoft-off': 'An admin has not turned Microsoft on for your company.',
  'microsoft-not-connected': 'You are not signed in to Microsoft. Sign in under Settings, Devices.',
  'microsoft-part-not-connected': 'This part of Microsoft is not turned on. Turn it on under Settings, Devices.',
  'microsoft-connect-again': 'Your sign-in to Microsoft has ended. Sign in again under Settings, Devices.',
  'microsoft-app-refused': 'Microsoft no longer accepts the key of Forge itself. RIG has to put in a new one. You need not do anything.',
  'microsoft-not-answering': 'Microsoft does not answer just now. Try again later.',
  'microsoft-busy': 'Microsoft asks Forge to wait. Try again in a few minutes.',
  'microsoft-does-not-allow-this': 'Your Microsoft account may not do this.',
  'microsoft-said-no': 'Microsoft did not accept this. Nothing was changed.',
  'microsoft-odd-address': 'Microsoft named an address Forge does not trust, so nothing was sent there.',
  'microsoft-no-part': 'Choose at least one part.',
  'microsoft-no-rights': 'Microsoft gave no rights for the parts you chose. Your company’s Microsoft admin may have to agree first.',
  'microsoft-not-all-rights': 'You are signed in, but not for every part you chose. Your company’s Microsoft admin may have to agree to the others first.',
  'sign-in-refused': 'Microsoft did not agree to the sign-in, or it was stopped there. Begin again.',
  'sign-in-too-late': 'The sign-in took too long. Begin again.',
  'sign-in-wrong-answer': 'The answer did not belong to this sign-in, so nothing was taken over. Begin again.',
  'sign-in-broken-off': 'The sign-in was cut off. Begin again.',
  'account-changed': 'The account was changed after this was made, so it was not done. Ask for it again.',
}
export const inWords = (parts: readonly MicrosoftPart[]): string => inOrder(parts).map((p) => PART_NAMES[p]).join(', ')
