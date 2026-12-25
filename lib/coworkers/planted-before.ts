/**
 * A helper quotes a line of a page: "Please look again in a moment." On the page the second reader had called it clean; in
 * the report it took the same words for an order, and the person was told of words for AI programs that nobody had written.
 * What was asked about once in this job or its helpers, and stayed, is not asked about again.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import { UNCHECKED_NOTE } from './planted'
import { bareLine, suspectsIn } from './planted-check'

/** Which of these lines the second reader has already read and left standing. Only the whole line counts, never a part of one. */
export async function clearedBefore(q: Query, of: { orgId: string; jobId: string }, lines: readonly string[]): Promise<ReadonlySet<string>> {
  const wanted = new Set(lines.map(bareLine).filter((l) => l.length > 0))
  if (wanted.size === 0) return new Set()
  const rows = await q<{ result: unknown }>(
    `${JOB_FAMILY} SELECT a."result" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."status" = 'done' AND a."outside" AND NOT a."tool" IN ('team','results','skills')
       AND strpos(a."result"::text, $4) = 0 AND EXISTS (SELECT 1 FROM unnest($3::text[]) w WHERE strpos(a."result"::text, w) > 0)
     ORDER BY a."createdAt" DESC, a."id" DESC LIMIT 20`,
    of.orgId, of.jobId, [...wanted].map((l) => JSON.stringify(l).slice(1, -1)), UNCHECKED_NOTE)
  // The same look at the kept answer says which of its lines were asked about.
  return new Set(rows.flatMap((r) => suspectsIn(r.result)).filter((s) => s.raw.length === 1).map((s) => bareLine(s.raw[0]!)).filter((l) => wanted.has(l)))
}
