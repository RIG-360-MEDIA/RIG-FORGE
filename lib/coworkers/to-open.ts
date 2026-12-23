/**
 * A connected tool may ask that the person opens an address (to sign in there, to pay, to agree to something). Forge only
 * shows it: in full, with the place it leads to. Nothing here or anywhere else opens it. The person says "opened" or "no",
 * and only that is told to the tool; a coworker cannot say it for them.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { appendRecord } from './record'

/** `message`: the tool's own words, plain text from outside. `strange`: the name is written with letters that can look like others. */
export interface ToOpen { actionId: string; key: string; tool: string; message: string; address: string; host: string; strange: boolean; said: 'opened' | 'no' | null; at: Date }
const kept = z.object({ keep: z.object({ asks: z.record(z.string(), z.object({ message: z.string(), url: z.string().optional() })) }) })
const toolName = z.object({ tool: z.object({ name: z.string() }) })

interface Row { id: string; args: unknown; result: unknown; finishedAt: Date; jobId: string; said: Record<string, 'opened' | 'no'> | null }
const ASKED = `SELECT a."id", a."args", a."result", a."finishedAt", a."jobId", (SELECT jsonb_object_agg(o."key", o."said") FROM "CoworkerOpened" o WHERE o."organizationId" = a."organizationId" AND o."actionId" = a."id") AS "said"
  FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" AND j."organizationId" = a."organizationId"
  WHERE a."organizationId" = $1 AND j."userId" = $2 AND a."tool" = 'added' AND a."status" = 'failed' AND a."reason" = 'tool-asks'`

function placesOf(r: Row): ToOpen[] {
  const [k, t] = [kept.safeParse(r.result), toolName.safeParse(r.args)]
  if (!k.success) return []
  return Object.entries(k.data.keep.asks).flatMap(([key, a]) => {
    if (!a.url) return []
    const u = new URL(a.url)
    return [{ actionId: r.id, key, tool: t.success ? t.data.tool.name : '', message: noHidden(a.message).slice(0, 1000), address: u.href, host: u.host, strange: /(^|\.)xn--/.test(u.host), said: r.said?.[key] ?? null, at: r.finishedAt }]
  })
}

/** The addresses the tools of this job asked about, the newest first. Only for the person whose job it is. */
export async function toOpen(db: CoworkerDb, who: Person, jobId: string): Promise<ToOpen[]> {
  const rows = await db.tx((q) => q<Row>(`${ASKED} AND a."jobId" = $3 ORDER BY a."finishedAt" DESC, a."id" LIMIT 20`, who.orgId, who.userId, jobId))
  return rows.flatMap(placesOf)
}

/** What the person says to one address. They may change their mind until the tool is asked again. */
export async function sayOpened(db: CoworkerDb, who: Person, a: { actionId: string; key: string; opened: boolean }, now = new Date()): Promise<boolean> {
  return db.tx(async (q) => {
    const [r] = await q<Row>(`${ASKED} AND a."id" = $3`, who.orgId, who.userId, a.actionId)
    const place = r && placesOf(r).find((p) => p.key === a.key)
    if (!r || !place) return false
    const said = a.opened ? 'opened' : 'no'
    if (place.said === said) return true
    await q(`INSERT INTO "CoworkerOpened" ("organizationId","userId","actionId","key","said","at") VALUES ($1,$2,$3,$4,$5,$6::timestamptz) ON CONFLICT ("organizationId","actionId","key") DO UPDATE SET "said" = EXCLUDED."said", "at" = EXCLUDED."at"`, who.orgId, who.userId, a.actionId, a.key, said, now.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: a.opened ? 'address-opened' : 'address-not-opened', jobId: r.jobId, actionId: r.id, actorId: who.userId, summary: `${place.tool}: ${place.host}` }, now)
    return true
  })
}

/** For the tool itself, when it is called again. */
export async function openedFor(db: CoworkerDb, c: { orgId: string; userId: string }, actionId: string): Promise<Map<string, 'opened' | 'no'>> {
  const rows = await db.tx((q) => q<{ key: string; said: 'opened' | 'no' }>(`SELECT "key","said" FROM "CoworkerOpened" WHERE "organizationId" = $1 AND "userId" = $2 AND "actionId" = $3`, c.orgId, c.userId, actionId))
  return new Map(rows.map((r) => [r.key, r.said]))
}
