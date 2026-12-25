/**
 * A report of the firm's own data stands on fixed reads: the projects, their state, the tasks, the open questions. The
 * program looks afterwards which of them came through. What did not is written under the report, whatever the model says:
 * a report that silently leaves something out is worse than none.
 */
import type { Query } from './db'
import { BUILT_IN } from './skills-list'

interface Seen { name: string; status: string; hash: string }
export interface Gap { read: string; /** none: never looked up. all: every try failed. some: failed for a part. */ how: 'none' | 'all' | 'some'; failed: number; of: number }

/** Pure: which of the fixed reads are missing, whole or in part. The same call made again and answered counts as answered. */
export function gapsIn(reads: readonly string[], seen: readonly Seen[]): Gap[] {
  return reads.flatMap((read): Gap[] => {
    const calls = new Map<string, boolean>()
    for (const s of seen) if (s.name === read) calls.set(s.hash, calls.get(s.hash) === true || s.status === 'done')
    const failed = [...calls.values()].filter((ok) => !ok).length
    if (calls.size === 0) return [{ read, how: 'none', failed: 0, of: 0 }]
    return failed === 0 ? [] : [{ read, how: failed === calls.size ? 'all' : 'some', failed, of: calls.size }]
  })
}

const HEAD = 'Not available for this report:'
const line = (g: Gap, what: string): string => g.how === 'none' ? `- ${what}: not looked up` : g.how === 'all' ? `- ${what}: could not be read` : `- ${what}: ${g.failed} of ${g.of} could not be read`

/** Call when a job ends as done. Only for a job that worked by a ready skill with fixed reads. */
export async function withFixedReads(q: Query, job: { organizationId: string; id: string; parentJobId: string | null }, answer: string): Promise<{ answer: string; gaps: boolean }> {
  if (job.parentJobId) return { answer, gaps: false }
  const used = await q<{ skillId: string }>(`SELECT DISTINCT "skillId" FROM "CoworkerSkillUse" WHERE "organizationId" = $1 AND "jobId" = $2 AND "how" IN ('read','chosen')`, job.organizationId, job.id)
  const names = Object.assign({}, ...BUILT_IN.filter((s) => used.some((u) => u.skillId === s.id)).map((s) => s.reads ?? {})) as Record<string, string>
  const reads = Object.keys(names)
  if (reads.length === 0) return { answer, gaps: false }
  const seen = await q<Seen>(
    `WITH RECURSIVE family AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)
     SELECT a."tool" || '.' || a."action" AS "name", a."status", a."hash" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" || '.' || a."action" = ANY($3::text[])`, job.organizationId, job.id, reads)
  const gaps = gapsIn(reads, seen)
  if (gaps.length === 0) return { answer, gaps: false }
  const text = [HEAD, ...gaps.map((g) => line(g, names[g.read]!))].join('\n')
  // "Thank you" afterwards is answered without the same list again.
  const told = await q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'coworker' AND position($3 IN "text") > 0 LIMIT 1`, job.organizationId, job.id, text)
  return { answer: told.length > 0 ? answer : `${answer}\n\n${text}`, gaps: true }
}
