/**
 * What a repeating job needs and what of it is not there: a sign-in, the person's PC, a tool an admin turned off. Read by
 * code from its task, each time the list is shown, so the mark goes by itself as soon as the person has connected it. It is
 * a word of warning and holds nothing back: a run does what it can and says what it could not.
 */
import type { Query } from './db'
import { coworkerFor } from './mates'
import type { Coworker } from './people'
import type { Person } from './passkeys'
import { closedFor, closedTools } from './rights'
import { plainText } from './say-when'

type Part = 'mail' | 'calendar' | 'contacts' | 'drive' | 'onedrive' | 'pc'
export type Connect = 'google' | 'microsoft' | 'computer' | 'admin'
export interface Missing { /** What it needs: `mail`, `calendar`, `contacts`, `drive`, `pc`, or the name of a service the firm added. */ need: string; why: 'not-connected' | 'connect-again' | 'switched-off' | 'closed-for-you'; says: string; /** What the button leads to. */ connect: Connect | null }
interface Job { kind: string; goal: string; coworkerId: string; needsComputer: boolean; /** What starts it. */ onlyIf?: string | null }
/** Without this it would never start, whoever does the work. */
const startsBy = (s: { onlyIf?: string | null }): 'calendar' | 'drive' | null => (s.onlyIf === 'event' ? 'calendar' : s.onlyIf === 'drive-file' ? 'drive' : null)

const w = (list: string): RegExp => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, 'u')
const SAYS: ReadonlyArray<readonly [Part, RegExp]> = [
  ['mail', w('e-?mails?|mails?|gmail|inbox|mailbox|मेल|ईमेल|मेलबॉक्स|इनबॉक्स')],
  ['calendar', w('calendars?|my (?:day|meetings|appointments)|meri meetings?|कैलेंडर|मेरी मीटिंग')],
  ['contacts', w('(?:my|google) contacts')],
  ['drive', w('google drive|(?:my|the|our|on|in|from|to) drive|drive (?:folder|files?)|ड्राइव')],
  ['onedrive', w('one ?drive|share ?point')],
  ['pc', w('(?:my|on the|on my|from my) (?:pc|computer|laptop|desktop)|(?:mere|apne) (?:pc|computer|laptop)|मेरे (?:कंप्यूटर|लैपटॉप)')],
]
const NAME: Readonly<Record<Part, string>> = { mail: 'your Google mail', calendar: 'your Google calendar', contacts: 'your Google contacts', drive: 'your Google Drive', onedrive: 'your OneDrive', pc: 'your PC' }
/** Without one of these a permission of Google does not reach that part. The same as in lib/google/oauth.ts. */
const SCOPES: Readonly<Record<Exclude<Part, 'pc' | 'onedrive'>, readonly string[]>> = { mail: ['gmail.send', 'gmail.metadata', 'gmail.readonly'], calendar: [''], contacts: ['contacts'], drive: ['drive.file', 'drive.metadata.readonly', 'drive.readonly'] }

export function needsOf(s: Pick<Job, 'kind' | 'goal' | 'needsComputer' | 'onlyIf'>): Part[] {
  if (s.kind === 'mail') return ['mail']
  if (s.kind === 'folder') return ['pc']
  if (s.kind !== 'job') return []
  const t = plainText(s.goal)
  return SAYS.filter(([part, words]) => words.test(t) || (part === 'pc' && s.needsComputer) || part === startsBy(s)).map(([part]) => part)
}

const reaches = (c: Coworker | null, tool: string): boolean => c !== null && (c.asks.length > 0 || c.tools.some((p) => p.split('.')[0] === tool))

export interface Connected { /** null: it cannot be seen here, so nothing is said about it. */ scopes: string | null | undefined; pc: boolean; off: ReadonlySet<string>; closed: ReadonlySet<string>; /** Parts turned on at Microsoft, and whether that sign-in still works. */ microsoft?: { parts: readonly string[]; works: boolean }; /** Services the firm added that do not work now. */ added: ReadonlyArray<{ name: string; status: string }> }
/** Looked up once for the whole list. */
export async function connectedFor(q: Query, who: Person): Promise<Connected> {
  const [there] = await q<{ ok: boolean }>(`SELECT count(*) = 1 AS "ok" FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'GoogleIntegration' AND column_name = 'scopes'`)
  const google = there!.ok ? await q<{ scopes: string }>(`SELECT "scopes" FROM "GoogleIntegration" WHERE "userId" = $1 AND "organizationId" = $2`, who.userId, who.orgId) : null
  const pc = await q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'windows' AND "removedAt" IS NULL LIMIT 1`, who.orgId, who.userId)
  const off = await q<{ target: string }>(`SELECT CASE "scope" WHEN 'tool' THEN "target" ELSE '*' END AS "target" FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND ("scope" IN ('all','tool') OR ("scope" = 'person' AND "target" = $2))`, who.orgId, who.userId)
  const [ms] = await q<{ parts: string[]; works: boolean }>(`SELECT m."parts", m."refresh" IS NOT NULL AND EXISTS (SELECT 1 FROM "CoworkerMicrosoftFirm" f WHERE f."organizationId" = $1 AND f."on") AS "works" FROM "CoworkerMicrosoft" m WHERE m."organizationId" = $1 AND m."userId" = $2`, who.orgId, who.userId)
  const added = await q<{ name: string; status: string }>(`SELECT "name","status" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "status" <> 'on'`, who.orgId)
  return { scopes: google === null ? null : google[0]?.scopes, pc: pc.length > 0, off: new Set(off.map((s) => s.target)), closed: closedTools(await closedFor(q, who)), microsoft: ms ?? { parts: [], works: true }, added }
}

const cap = (t: string): string => t[0]!.toUpperCase() + t.slice(1)
export function missingFor(s: Job, coworker: Coworker | null, is: Connected): Missing[] {
  const out: Missing[] = []
  for (const part of needsOf(s)) {
    if (is.off.has('*') || is.off.has(part)) { out.push({ need: part, why: 'switched-off', says: `${cap(NAME[part])}: an admin has turned this off`, connect: 'admin' }); continue }
    if (is.closed.has(part)) { out.push({ need: part, why: 'closed-for-you', says: `${cap(NAME[part])}: an admin has closed this for you`, connect: 'admin' }); continue }
    // Another coworker, or nobody, does this part: that is not a matter of signing in.
    if (s.kind === 'job' && part !== startsBy(s) && !reaches(coworker, part)) continue
    if (part === 'pc') { if (!is.pc) out.push({ need: part, why: 'not-connected', says: 'Your PC is not connected', connect: 'computer' }); continue }
    // Forge itself looks for new emails and events only at Google, so what starts a job must be there.
    if (part !== startsBy(s) && is.microsoft?.parts.includes(part === 'onedrive' ? 'files' : part)) { if (!is.microsoft.works) out.push({ need: part, why: 'connect-again', says: 'Your sign-in to Microsoft has ended', connect: 'microsoft' }); continue }
    if (part === 'onedrive') { if (is.microsoft) out.push({ need: part, why: 'not-connected', says: `${cap(NAME[part])} is not connected`, connect: 'microsoft' }); continue }
    if (is.scopes === null) continue
    if (is.scopes === undefined) out.push({ need: part, why: 'not-connected', says: `${cap(NAME[part])} is not connected`, connect: 'google' })
    else if (!SCOPES[part].some((x) => is.scopes!.includes(x))) out.push({ need: part, why: 'connect-again', says: `${cap(NAME[part])} must be connected again: Google has not allowed this part`, connect: 'google' })
  }
  const t = plainText(s.goal)
  if (s.kind === 'job') for (const a of is.added) if (a.name.length >= 3 && w(plainText(a.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t)) out.push({ need: a.name, why: a.status === 'off' ? 'switched-off' : 'not-connected', says: `${a.name} ${a.status === 'off' ? 'is turned off' : 'is not ready to use yet'}`, connect: 'admin' })
  return out
}

/** For one job. */
export async function missingNow(q: Query, who: Person, s: Job): Promise<Missing[]> {
  return missingFor(s, await coworkerFor(q, who, s.coworkerId), await connectedFor(q, who))
}
