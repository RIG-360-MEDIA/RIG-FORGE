/**
 * A site that failed three times in a row in this job, or in a helper of it, is left alone: a small model tries the same
 * dead site again and again, and the site's owner does not want that either. A page of it that works starts the count
 * again, and so does a new message from the person.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import type { ActionDef } from './tools'

const MOST_FAILURES = 3
/** The site itself did not answer or did not let us in. A page that is not there says nothing about the site. */
const SITE_FAULT = /^(timeout|no-such-site|page-too-slow|page-not-reached|page-broken|page-refused-us|not-answering|answered-5)/

export const hostOf = (address: string): string | null => (/^https?:\/\//i.test(address) && URL.canParse(address) ? new URL(address).hostname.toLowerCase().replace(/^www\./, '') : null)

/** The site that rests now, or null. */
export async function restingSite(q: Query, job: { organizationId: string; id: string }, def: ActionDef<unknown>, args: unknown): Promise<string | null> {
  if (def.risk !== 'R') return null
  const hosts = new Set((def.outgoing?.(args) ?? []).filter((o) => o.kind === 'address').flatMap((o) => hostOf(o.value) ?? []))
  for (const host of hosts) {
    const rows = await q<{ status: string; reason: string | null; args: unknown }>(
      `${JOB_FAMILY} SELECT a."status", a."reason", a."args" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."risk" = 'R' AND a."status" IN ('done','failed')
         AND strpos(lower(a."args"::text), $3) > 0
         AND a."finishedAt" > COALESCE((SELECT max(m."createdAt") FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person'), '-infinity')
       ORDER BY a."finishedAt" DESC, a."status" ASC LIMIT 30`,
      job.organizationId, job.id, host,
    )
    if (failuresInARow(rows.filter((r) => opens(r.args, host))) >= MOST_FAILURES) return host
  }
  return null
}

const opens = (args: unknown, host: string): boolean =>
  typeof args === 'object' && args !== null && Object.values(args).some((v) => typeof v === 'string' && hostOf(v) === host)

/** Newest first; of two at the same moment the one that worked. What is no fault of the site neither counts nor ends the row. */
function failuresInARow(rows: ReadonlyArray<{ status: string; reason: string | null }>): number {
  const worked = rows.findIndex((r) => r.status === 'done')
  return (worked < 0 ? rows : rows.slice(0, worked)).filter((r) => SITE_FAULT.test(r.reason ?? '')).length
}
