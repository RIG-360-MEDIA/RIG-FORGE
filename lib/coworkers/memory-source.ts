/**
 * A note that a coworker made after reading an app is used only while the person still has that app (OD25). When Drive is
 * taken away, what was learned from Drive rests: it is not deleted, and comes back with the connection.
 */
import type { Query } from './db'
import type { Person } from './passkeys'

/** Each part of the Google account is allowed on its own. */
const GOOGLE: Readonly<Record<string, RegExp>> = { mail: /gmail\.(?:send|metadata|readonly)/, calendar: /calendar\.(?:events|freebusy)/, contacts: /contacts/, drive: /drive\.(?:file|metadata\.readonly|readonly)/ }
/** The same tools can work with Outlook. OneDrive has its own. */
const MICROSOFT: Readonly<Record<string, string>> = { mail: 'mail', calendar: 'calendar', onedrive: 'files' }
/** Tools the firm added, and accounts on social media. The id stands in what the coworker asked for. */
const ADDED: Readonly<Record<string, string>> = { added: 'tool', social: 'account' }

/** The apps this job and its helpers read so far. */
export async function appsRead(q: Query, orgId: string, jobId: string): Promise<string[]> {
  const rows = await q<{ tool: string; id: string | null }>(
    `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT DISTINCT "tool", COALESCE("args" #>> '{tool,id}', "args" #>> '{account,id}') AS id FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) AND "status" = 'done' AND "risk" = 'R' AND "tool" = ANY($3::text[]) ORDER BY "tool", 2 LIMIT 20`,
    orgId, jobId, [...new Set([...Object.keys(GOOGLE), ...Object.keys(MICROSOFT), ...Object.keys(ADDED)])])
  return rows.flatMap((r) => (r.tool in ADDED ? (r.id ? [`${r.tool}:${r.id}`] : []) : [r.tool]))
}

/** Which of these apps the person cannot use now. */
export async function appsGone(q: Query, who: Person, apps: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = [...new Set(apps)]
  if (asked.length === 0) return new Set()
  const [g] = await q<{ scopes: string }>(`SELECT "scopes" FROM "GoogleIntegration" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
  const microsoft = new Set((await q<{ parts: string[] }>(`SELECT m."parts" FROM "CoworkerMicrosoft" m JOIN "CoworkerMicrosoftFirm" f ON f."organizationId" = m."organizationId" AND f."on" WHERE m."organizationId" = $1 AND m."userId" = $2 AND m."refresh" IS NOT NULL`, who.orgId, who.userId)).flatMap((r) => r.parts))
  const off = new Set((await q<{ t: string }>(`SELECT "target" AS t FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND "scope" = 'tool'`, who.orgId)).map((r) => r.t))
  const on = new Set((await q<{ id: string }>(`SELECT "id" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "status" = 'on'`, who.orgId)).map((r) => r.id))
  return new Set(asked.filter((a) => {
    const [tool, id] = [a.split(':')[0]!, a.slice(a.indexOf(':') + 1)]
    return off.has(tool) || (tool in ADDED ? !on.has(id) : !(microsoft.has(MICROSOFT[tool] ?? '') || (GOOGLE[tool]?.test(g?.scopes ?? '') ?? false)))
  }))
}

/** Leaves out the notes that rest. */
export async function withTheirApps<T extends { fromApps: string[] }>(q: Query, who: Person, notes: readonly T[]): Promise<T[]> {
  const gone = await appsGone(q, who, notes.flatMap((n) => n.fromApps))
  return gone.size === 0 ? [...notes] : notes.filter((n) => !n.fromApps.some((a) => gone.has(a)))
}
