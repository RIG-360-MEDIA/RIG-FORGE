/**
 * How long a job really worked: the time in which a model was asked or a step ran, with all its helpers. Waiting for a yes,
 * for an answer or for a model that is away does not count. Things done side by side count once.
 */
import type { Query } from './db'

export interface Span { from: number; to: number }
/** The time covered by at least one of them. */
export function covered(spans: readonly Span[]): number {
  let [sum, end] = [0, -Infinity]
  for (const s of [...spans].filter((x) => x.to > x.from).sort((a, b) => a.from - b.from)) {
    sum += Math.max(0, s.to - Math.max(s.from, end))
    end = Math.max(end, s.to)
  }
  return sum
}

/** For each of these jobs that a person or a repeating job started: milliseconds of work. */
export async function workTime(q: Query, orgId: string, roots: readonly string[], now: Date): Promise<Map<string, number>> {
  const rows = roots.length === 0 ? [] : await q<{ root: string; from: Date; to: Date }>(
    `WITH RECURSIVE fam AS (SELECT "id" AS "root", "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) UNION SELECT f."root", c."id" FROM "CoworkerJob" c JOIN fam f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)
     SELECT f."root", m."createdAt" AS "from", COALESCE(m."finishedAt", $3::timestamptz) AS "to" FROM fam f JOIN "CoworkerModelCall" m ON m."organizationId" = $1 AND m."jobId" = f."id" WHERE m."finishedAt" IS NOT NULL OR m."status" = 'running'
     UNION ALL SELECT f."root", a."startedAt", COALESCE(a."finishedAt", $3::timestamptz) FROM fam f JOIN "CoworkerAction" a ON a."organizationId" = $1 AND a."jobId" = f."id" WHERE a."startedAt" IS NOT NULL AND (a."finishedAt" IS NOT NULL OR a."status" = 'running')`, orgId, roots, now.toISOString())
  const spans = new Map<string, Span[]>(roots.map((r) => [r, []]))
  for (const r of rows) spans.get(r.root)?.push({ from: r.from.getTime(), to: r.to.getTime() })
  return new Map([...spans].map(([k, v]) => [k, covered(v)]))
}
