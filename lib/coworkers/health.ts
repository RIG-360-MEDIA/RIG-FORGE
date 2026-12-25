/**
 * What goes wrong again and again in a firm, for its admins. Counted from the record, without a model. It names the tool
 * and how it failed, never what a person asked for or what stood in a file: only fixed words of the program come out.
 */
import type { Query } from './db'
import type { Person } from './passkeys'
import { actionName } from './visible'

/** A read has no name on a card of its own. */
const TOOLS: Readonly<Record<string, string>> = {
  added: 'Added tool', apps: 'Windows programs', bylaws: 'Bylaws', calendar: 'Calendar', chats: 'Forge messages', contacts: 'Contacts', docs: 'Making documents', drive: 'Google Drive', onedrive: 'OneDrive and SharePoint', files: 'Files', forms: 'Web forms', knowledge: 'Company knowledge', library: 'Learned documents',
  mail: 'Email', page: 'Chrome', payments: 'Payments', pc: 'Folders on the PC', pdf: 'PDFs', pictures: 'Pictures', projects: 'Projects', proposals: 'Proposals', social: 'Social media', tasks: 'Tasks', team: 'Asking a coworker', tickets: 'Tickets', web: 'Web',
}
const named = (tool: string, action: string): string => { const n = actionName(tool, action); return n === `${action} (${tool})` ? `${TOOLS[tool] ?? tool}: ${action}` : n }

export interface Trouble { tool: string; action: string; /** The program's own word for it. */ code: string; what: string; say: string; times: number; people: number; last: Date }

export const HEALTH_DAYS = 7
export const OFTEN = 3
/** A reason may go on with words from a file or a mail. Only a fixed word at its beginning is ever used. */
const CODE = `CASE WHEN split_part(a."reason", ':', 1) ~ '^[a-z][a-z0-9]*(-[a-z0-9]+){0,6}$' THEN split_part(a."reason", ':', 1) ELSE NULL END`
/** The coworker chose something wrong, or a rule held it back. It reads that and does it another way: nothing is broken. */
const ITS_OWN = '^(empty|enough|closed|not-(found|allowed|a-|now)|no-(such|answer-to)|name-does|three-|this-|the-sum|only-|nothing-|picture-too|files-too|drafts-|do-it|changed-|file-changed|cannot-be-deleted|bad-|another-|a-|look-again|said-no|holds-|too-many|did-not-happen|job-|tool-asks|broken-blank)'

const SAY: Readonly<Record<string, string>> = {
  timeout: 'took too long', 'took-too-long': 'took too long', 'tool-error': 'broke off', 'tool-not-answering': 'did not answer', 'no-answer': 'did not answer', 'search-not-working': 'did not answer', 'service-said-no': 'was refused by the service', 'tool-said': 'was refused by the service',
  'key-refused': 'was refused: the key is no longer good', 'key-cannot-be-opened': 'has a key that can no longer be read: put it in again', 'microsoft-connect-again': 'needs somebody to sign in to Microsoft again', 'microsoft-app-refused': 'was refused by Microsoft: the key of Forge itself is no longer good', 'google-connect-again': 'needs Google to be connected again', 'autodesk-connect-again': 'needs Autodesk to be connected again', 'autodesk-app-refused': 'does not accept the number or secret of Forge itself: whoever runs Forge has to look', 'computer-not-connected': 'found the PC switched off or not connected', 'account-not-set': 'has no account set up',
  'office-not-working': 'did not work: the program for documents is not running', 'could-not-be-made': 'could not make the file',
  'tool-changed': 'was changed by its maker: look at it and allow it again', 'tool-speaks-another-version': 'speaks another version', 'unreadable-answer': 'gave an answer that could not be read', 'result-too-large': 'gave too much at once', 'no-access': 'was not let in',
}

const sql = (firm: string): string => `SELECT a."organizationId", a."tool", a."action", ${CODE} AS "code", count(*)::int AS "times", count(DISTINCT j."userId")::int AS "people", max(a."createdAt") AS "last"
  FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
  WHERE ${firm} a."createdAt" > $1::timestamptz AND a."status" IN ('failed','unsure') AND ${CODE} IS NOT NULL AND NOT (${CODE} ~ '${ITS_OWN}')
  GROUP BY 1, 2, 3, 4 HAVING count(*) >= ${OFTEN} ORDER BY count(*) DESC, 2, 3, 4 LIMIT 200`
type Row = Omit<Trouble, 'what' | 'say'> & { organizationId: string }
const since = (now: Date): string => new Date(now.getTime() - HEALTH_DAYS * 86_400_000).toISOString()

/** A tool the firm added has a name its admin gave; ours have plain names. */
const plain = (r: Row): Trouble => ({ tool: r.tool, action: r.action, code: r.code, what: named(r.tool, r.action), say: SAY[r.code] ?? `did not work (${r.code})`, times: r.times, people: r.people, last: r.last })

/** For the admin's page. null: not an admin. */
export async function healthOf(q: Query, who: Person, now: Date): Promise<Trouble[] | null> {
  if ((await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 0) return null
  return (await q<Row>(sql(`a."organizationId" = $2 AND`), since(now), who.orgId)).map(plain)
}

/** For the watch: one finding for each trouble and admin. `goal` is what the note says. */
export async function troubles(q: Query, now: Date): Promise<Array<{ organizationId: string; userId: string; about: string; goal: string }>> {
  const rows = await q<Row>(sql(''), since(now))
  if (rows.length === 0) return []
  const admins = await q<{ organizationId: string; id: string }>(`SELECT "organizationId","id" FROM "User" WHERE "organizationId" = ANY($1::text[]) AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN') ORDER BY "createdAt","id"`, [...new Set(rows.map((r) => r.organizationId))])
  return rows.flatMap((r) => { const t = plain(r); return admins.filter((a) => a.organizationId === r.organizationId).slice(0, 5).map((a) => ({ organizationId: r.organizationId, userId: a.id, about: `${t.tool}.${t.action}:${t.code}`, goal: `"${t.what}" ${t.say} ${t.times} times in a week` })) })
}
