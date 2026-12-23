/**
 * Deletes everything of a firm after its second yes. Table by table in the order of the list, in small bites, each finished
 * by itself, so a crash only means that the next round goes on. At the end every table that has a firm in it is counted,
 * also ones this program has never heard of: it is only called gone when all of them are empty.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { firmName } from './firm-leaves'
import { DAY_MS } from './keep'
import { endSignIns } from './sign-in'
import { BITE, here, presentTables, quoted, TABLES } from './tables'
import { hasBell } from './take-away'

/** Services are told that their keys are over. One that does not answer for a day no longer holds this up. */
const WAIT_FOR_SERVICES_MS = DAY_MS
interface Going { id: string; organizationId: string; byUserId: string; confirmedBy: string; askedAt: Date; confirmedAt: Date; counts: Record<string, number>; place: { files?: number; signedOut?: boolean; /** The last line of the record in the firm's files, so they can still show that it is whole. */ last?: { seq: number; hash: string } | null } }

export class FirmDeleter {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number; bite?: number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Goes as far as it can. False when there is nothing to do, or it has to wait. */
  async runOne(): Promise<boolean> {
    const [l] = await this.cfg.db.tx((q) => q<Going>(`SELECT * FROM "CoworkerLeaving" WHERE "kind" = 'firm' AND "status" = 'deleting' ORDER BY "confirmedAt","id" LIMIT 1`))
    if (!l || !(await this.signedOut(l))) return false
    const org = l.organizationId
    // Twice: something may still have been written while the first round went over the tables.
    for (let round = 0; round < 2; round++) {
      const tables = await this.cfg.db.tx(presentTables)
      for (const [name, r] of here(tables, (x) => x.kept === undefined)) await this.empty(l, name, Math.min(r.bite ?? BITE, this.cfg.bite ?? BITE))
      await this.bells(l)
    }
    const left = await this.cfg.db.tx((q) => leftOf(q, org))
    if (left.length > 0) {
      await this.cfg.db.tx((q) => q(`UPDATE "CoworkerLeaving" SET "stuck" = $2 WHERE "id" = $1`, l.id, left.join(', ')))
      return false
    }
    await this.finish(l.id)
    return true
  }

  private async signedOut(l: Going): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      if (!l.place.signedOut) {
        for (const p of await q<{ id: string }>(`SELECT DISTINCT "pluginId" AS "id" FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "status" <> 'over'`, l.organizationId)) await endSignIns(q, l.organizationId, p.id, this.now())
        await q(`UPDATE "CoworkerLeaving" SET "place" = "place" || '{"signedOut":true}' WHERE "id" = $1`, l.id)
      }
      const open = await q(`SELECT 1 AS x FROM "CoworkerSignIn" WHERE "organizationId" = $1 AND "status" = 'ending' LIMIT 1`, l.organizationId)
      return open.length === 0 || this.now().getTime() - l.confirmedAt.getTime() > WAIT_FOR_SERVICES_MS
    })
  }

  private async empty(l: Going, name: string, n: number): Promise<void> {
    // A job that others hang on comes after them.
    const free = name === 'CoworkerJob' ? `AND NOT EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."parentJobId" = t."id")` : ''
    for (let did = 1; did > 0; ) {
      did = await this.cfg.db.tx(async (q) => {
        const rows = await q(`DELETE FROM ${quoted(name)} WHERE "organizationId" = $1 AND ctid = ANY(ARRAY(SELECT t.ctid FROM ${quoted(name)} t WHERE t."organizationId" = $1 ${free} LIMIT ${n})) RETURNING 1 AS x`, l.organizationId)
        if (rows.length > 0) await this.tally(q, l.id, name, rows.length)
        return rows.length
      })
    }
  }
  private async bells(l: Going): Promise<void> {
    await this.cfg.db.tx(async (q) => { if (await hasBell(q)) await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "linkTo" LIKE '/dashboard/coworkers%'`, l.organizationId) })
  }
  private tally(q: Query, id: string, name: string, n: number): Promise<unknown> {
    return q(`UPDATE "CoworkerLeaving" SET "counts" = jsonb_set("counts", ARRAY[$2], to_jsonb(COALESCE(("counts"->>$2)::int, 0) + $3::int)) WHERE "id" = $1`, id, name, n)
  }

  /** The written confirmation, and nothing else of the firm but the switch that keeps everything off. */
  private finish(id: string): Promise<void> {
    return this.cfg.db.tx(async (q) => {
      const [l] = await q<Going>(`SELECT * FROM "CoworkerLeaving" WHERE "id" = $1 AND "status" = 'deleting' FOR UPDATE`, id)
      if (!l) return
      const [u] = await q<{ name: string | null }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, l.organizationId, l.confirmedBy)
      await q(
        `INSERT INTO "CoworkerFirmGone" ("id","organizationId","firm","byUserId","byName","askedAt","confirmedAt","doneAt","counts","files","lastLine","lastHash") VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz,$8::timestamptz,$9::jsonb,$10::int,$11::bigint,$12)`,
        randomUUID(), l.organizationId, await firmName(q, l.organizationId), l.confirmedBy, u?.name ?? 'An admin', l.askedAt.toISOString(), l.confirmedAt.toISOString(), this.now().toISOString(), JSON.stringify(l.counts), l.place.files ?? 0, l.place.last?.seq ?? null, l.place.last?.hash ?? null)
      await q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = $1 AND "scope" <> 'all'`, l.organizationId)
      await q(`DELETE FROM "CoworkerLeaving" WHERE "organizationId" = $1`, l.organizationId)
      // Written last: the list outside the database then knows to delete it again after a restore.
      await q(`DELETE FROM "CoworkerGone" WHERE "organizationId" = $1`, l.organizationId)
      await q(`INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES ($1,'firm',$1)`, l.organizationId)
    })
  }
}

/** Every table of coworkers with a firm in it that still holds something of this one. It does not trust the list. */
export async function leftOf(q: Query, orgId: string): Promise<string[]> {
  const out: string[] = []
  for (const [name, t] of await presentTables(q)) {
    if (!t.columns.has('organizationId') || TABLES[name]?.kept !== undefined) continue
    if ((await q(`SELECT 1 AS x FROM ${quoted(name)} WHERE "organizationId" = $1 LIMIT 1`, orgId)).length > 0) out.push(name)
  }
  return out
}

/** The confirmation as a small text to keep. */
export const confirmationText = (c: { firm: string; by: string; askedAt: Date; confirmedAt: Date; doneAt: Date; files: number; counts: Record<string, number>; lastLine: number | null; lastHash: string | null }): string => {
  const time = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  return ['Confirmation of deletion', '', `Company: ${c.firm}`, `Asked for on: ${time(c.askedAt)}`, `Confirmed by: ${c.by}, on ${time(c.confirmedAt)}, with the name of the company typed and a device check`, `Finished on: ${time(c.doneAt)}`, `Files taken before: ${c.files}`, '',
    'Everything the coworkers in Forge held of this company was deleted for good:', ...Object.entries(c.counts).sort().map(([k, n]) => `  ${k.replace(/^Coworker/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}: ${n}`), '',
    ...(c.lastHash ? [`Last line of the record in your files: number ${c.lastLine}, ${c.lastHash}`, 'The record is whole when its last line has this number and this sum, and every line fits the one before.', ''] : []),
    'Still there: this confirmation, and the switch that keeps coworkers off. Copies in backups go when the backups run out; if one is ever put back, the deletion is done again.', ''].join('\r\n')
}
