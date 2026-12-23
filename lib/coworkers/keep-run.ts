/**
 * The clean-up (S13): deletes what is over its time, firm by firm, in small bites. Each bite is a step of its own, so a crash
 * loses nothing and the next round goes on. What went is counted in the same step and written into the firm's record as one line.
 */
import type { CoworkerDb, Query } from './db'
import { cutoffs, DAY_MS, HELD, holdsFast, IS_PICTURE, keepTimes, type KeepTimes, type WouldGo } from './keep'
import { endOldOffers } from './hand-over'
import { appendRecord } from './record'
import { shortenRecord } from './record-cut'
import { presentTables } from './tables'
import { takeSteps, takeTalk, type Tables } from './take-away'
import { FINISHED } from './wake'

const FILES_AT_ONCE = 50
/** For one firm in one round. The rest comes with the next one, so no firm waits for a big one. */
const MOST_TALKS = 300
const NOTHING: WouldGo = { talks: 0, steps: 0, pictures: 0, files: 0, lines: 0 }

export class Keeper {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number; most?: number; bite?: number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Every firm that has anything here, also one that no longer uses coworkers. One that fails does not hold up the next. */
  async allFirms(onError: (error: unknown) => void = (e) => { throw e }): Promise<void> {
    const firms = await this.cfg.db.tx((q) => q<{ o: string }>(`SELECT DISTINCT "organizationId" AS o FROM "CoworkerJob" UNION SELECT DISTINCT "organizationId" FROM "CoworkerRecord" ORDER BY 1`))
    for (const { o } of firms) await this.firm(o).catch(onError)
  }

  async firm(orgId: string): Promise<WouldGo> {
    const { times, tables, going } = await this.cfg.db.tx(async (q) => ({ times: await keepTimes(q, orgId), tables: await presentTables(q), going: (await q(`SELECT 1 AS x FROM "CoworkerLeaving" WHERE "organizationId" = $1 AND "kind" = 'firm' AND "status" IN ('exporting','ready','deleting')`, orgId)).length > 0 }))
    // A firm that is packing its things gets all of them.
    if (going) return NOTHING
    const c = cutoffs(times, this.now())
    await this.talks(orgId, tables, c, 'talks')
    await this.talks(orgId, tables, c, 'steps')
    await this.files(orgId, c.pictureDays, 'pictures')
    await this.files(orgId, c.fileDays, 'files')
    await this.small(orgId, c.stepDays!)
    await shortenRecord(this.cfg.db, orgId, new Date(c.recordDays!), this.now(), { bite: this.cfg.bite, took: (q, n) => this.tally(q, orgId, 'lines', n) })
    return this.finish(orgId)
  }

  private async talks(orgId: string, tables: Tables, c: Record<keyof KeepTimes, string | null>, what: 'talks' | 'steps'): Promise<void> {
    const before = what === 'talks' ? c.talkDays : c.stepDays
    if (before === null) return
    const left: string[] = []
    for (let n = 0; n < (this.cfg.most ?? MOST_TALKS); n++) {
      const did = await this.cfg.db.tx(async (q): Promise<string | null | true> => {
        const [j] = await q<{ id: string }>(
          `SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."parentJobId" IS NULL AND j."checkId" IS NULL AND j."status" = ANY($2::text[]) AND j."updatedAt" < $3::timestamptz AND ($5::boolean OR j."stepsGoneAt" IS NULL)
             AND NOT ${HELD('j')} AND NOT j."id" = ANY($4::text[]) ORDER BY j."updatedAt", j."id" LIMIT 1`, orgId, FINISHED, before, left, what === 'talks')
        if (!j) return null
        const took = what === 'talks' ? await takeTalk(q, orgId, j.id, { tables, before }) : await takeSteps(q, orgId, j.id, this.now(), { tables, before })
        if (took !== true) return j.id
        await this.tally(q, orgId, what, 1)
        return true
      })
      if (did === null) return
      if (did !== true) left.push(did)
    }
  }

  /** The row stays with its name and size, so the talk still reads the same; the page says that it is gone. */
  private async files(orgId: string, before: string | null, what: 'pictures' | 'files'): Promise<void> {
    if (before === null) return
    for (let n = 1; n > 0; ) {
      n = await this.cfg.db.tx(async (q) => {
        await holdsFast(q, orgId)
        const rows = await q(
          `UPDATE "CoworkerFile" SET "bytes" = '', "text" = NULL, "notes" = '{}', "goneAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" IN (
             SELECT f."id" FROM "CoworkerFile" f JOIN "CoworkerJob" j ON j."id" = f."jobId" AND j."organizationId" = $1 WHERE f."organizationId" = $1 AND f."goneAt" IS NULL AND octet_length(f."bytes") > 0 AND ${what === 'pictures' ? '' : 'NOT '}${IS_PICTURE}
               AND f."createdAt" < $3::timestamptz AND j."status" = ANY($2::text[]) AND NOT ${HELD('j')} ORDER BY f."createdAt", f."id" LIMIT ${this.cfg.bite ?? FILES_AT_ONCE} FOR UPDATE OF f SKIP LOCKED) RETURNING "id"`, orgId, FINISHED, before, this.now().toISOString())
        if (rows.length > 0) await this.tally(q, orgId, what, rows.length)
        return rows.length
      })
    }
  }

  /** Half-finished checks and codes that ran out long ago, and copies of web pages nobody watches any more. */
  private async small(orgId: string, before: string): Promise<void> {
    const month = new Date(this.now().getTime() - 30 * DAY_MS).toISOString()
    for (const table of ['CoworkerStepUp', 'CoworkerPasskeySetup', 'CoworkerPairing'] as const) await this.cfg.db.tx((q) => q(`DELETE FROM "${table}" WHERE "organizationId" = $1 AND "expiresAt" < $2::timestamptz`, orgId, month))
    await this.cfg.db.tx((q) => endOldOffers(q, orgId, this.now()))
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerPage" p WHERE p."organizationId" = $1 AND p."lookedAt" < LEAST($2::timestamptz, $3::timestamptz) AND NOT EXISTS (SELECT 1 FROM "CoworkerHold" h WHERE h."organizationId" = $1 AND h."endedAt" IS NULL AND (h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" = p."userId")))`, orgId, before, new Date(this.now().getTime() - 400 * DAY_MS).toISOString()))
  }

  private async tally(q: Query, orgId: string, what: keyof WouldGo, n: number): Promise<void> {
    await q(`INSERT INTO "CoworkerKeepRun" ("organizationId","${what}","startedAt") VALUES ($1,$2::int,$3::timestamptz) ON CONFLICT ("organizationId") DO UPDATE SET "${what}" = "CoworkerKeepRun"."${what}" + $2::int`, orgId, n, this.now().toISOString())
  }

  /** The one line. Also for a round before this one that was cut off. */
  private async finish(orgId: string): Promise<WouldGo> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<WouldGo>(`DELETE FROM "CoworkerKeepRun" WHERE "organizationId" = $1 RETURNING "talks","steps","pictures","files","lines"`, orgId)
      if (!n) return NOTHING
      await appendRecord(q, { orgId, event: 'cleaned-up', actorId: 'gate', summary: `over their time and deleted: ${n.talks} talks, the steps of ${n.steps} talks, ${n.pictures} pictures, ${n.files} files, ${n.lines} old lines of this record` }, this.now())
      return n
    })
  }
}
