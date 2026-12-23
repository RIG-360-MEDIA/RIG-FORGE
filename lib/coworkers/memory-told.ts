/** What the program itself told a job from memory, as it was stored: the notes it began with and what was added to later messages. For checks that ask where a figure comes from. */
import type { Query } from './db'
import { sourcesIn } from './memory-moment'

export async function toldFromMemory(q: Query, orgId: string, rootId: string): Promise<string[]> {
  const rows = await q<{ text: string }>(
    `WITH RECURSIVE team AS (SELECT "id","remembered" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id", c."remembered" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT "remembered" AS text FROM team WHERE COALESCE("remembered", '') <> '' UNION ALL SELECT m."extra" FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM team) AND m."extra" IS NOT NULL`, orgId, rootId)
  return rows.map((r) => sourcesIn(r.text)).filter((s) => s !== '')
}
