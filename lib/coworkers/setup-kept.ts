/**
 * How a coworker was set up, kept with the job. The engine is run again from the start after every wait, so it must find
 * its instructions and tools as they were then: a tool that was turned off or a new version of Forge may not change what
 * was already said and done. What is new counts from the next free place of the talk on.
 */
import { sha256Hex } from './canonical'
import type { Query } from './db'
import type { EngineTool, LaterSetup } from './engine'
import type { Lack } from './nearby'
import type { Shelf } from './tool-shelf'

export interface Setup { instructions: string; tools: readonly EngineTool[]; shelf?: Shelf; lacks?: Readonly<Record<string, Lack>> }

const read = (text: string): Setup => JSON.parse(text) as Setup

export async function keepSetup(q: Query, orgId: string, jobId: string, setup: Setup, now: Date): Promise<{ first: Setup; later: LaterSetup[] }> {
  const text = JSON.stringify({ instructions: setup.instructions, tools: setup.tools, shelf: setup.shelf, lacks: setup.lacks })
  const hash = sha256Hex(text)
  const kept = (): Promise<Array<{ place: number; hash: string }>> => q(`SELECT "place","hash" FROM "CoworkerJobSetup" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "place"`, orgId, jobId)
  const had = await kept()
  if (had.at(-1)?.hash !== hash) {
    await q(`INSERT INTO "CoworkerSetup" ("organizationId","hash","setup","createdAt") VALUES ($1,$2,$3,$4::timestamptz) ON CONFLICT DO NOTHING`, orgId, hash, text, now.toISOString())
    // Nothing was read at a place after `heard` yet, so nothing that was done can change by it.
    await q(
      `INSERT INTO "CoworkerJobSetup" ("organizationId","jobId","place","hash") SELECT "organizationId", "id", CASE WHEN $4::boolean THEN 0 ELSE "heard" + 1 END, $3 FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
       ON CONFLICT ("organizationId","jobId","place") DO UPDATE SET "hash" = EXCLUDED."hash"`, orgId, jobId, hash, had.length === 0)
  }
  const rows = await q<{ place: number; setup: string }>(
    `SELECT j."place", s."setup" FROM "CoworkerJobSetup" j JOIN "CoworkerSetup" s ON s."organizationId" = j."organizationId" AND s."hash" = j."hash" WHERE j."organizationId" = $1 AND j."jobId" = $2 ORDER BY j."place"`, orgId, jobId)
  const [first, ...later] = rows
  return { first: first ? read(first.setup) : setup, later: later.map((l) => ({ from: l.place, ...read(l.setup) })) }
}

/** Setups no job uses any more. A new one is left alone for a day: its job may be starting just now. */
export async function cleanSetups(q: Query, now: Date): Promise<number> {
  return (await q(
    `DELETE FROM "CoworkerSetup" s WHERE s."createdAt" < $1::timestamptz AND NOT EXISTS (SELECT 1 FROM "CoworkerJobSetup" j WHERE j."organizationId" = s."organizationId" AND j."hash" = s."hash") RETURNING s."hash"`,
    new Date(now.getTime() - 86_400_000).toISOString())).length
}
