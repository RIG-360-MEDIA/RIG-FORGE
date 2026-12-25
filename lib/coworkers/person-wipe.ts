/**
 * The quiet part after someone left: what only they could read is taken away, in small bites, each one finished by itself.
 * A crash loses nothing, the next round goes on. It never touches a colleague's rows or the firm's work.
 */
import type { CoworkerDb, Query } from './db'
import { holdsFast, onHold } from './keep'
import { appendRecord } from './record'
import { BITE, here, presentTables, quoted } from './tables'
import { hasBell, type Tables } from './take-away'
import { FINISHED } from './wake'

export interface WipeConfig {
  db: CoworkerDb
  now?: () => number
  bite?: number
  /** Memory's own way to forget one note with every copy of it in finished talks. Without it the note itself goes, and what jobs were told from it. */
  forget?: (q: Query, orgId: string, noteId: string, now: Date) => Promise<void>
}
type Bite = (q: Query, orgId: string, userId: string, n: number) => Promise<number>
interface Step { name: string; go: Bite }

const ENDED = `j."organizationId" = $1 AND j."userId" = $2 AND j."status" = ANY('{${FINISHED.join(',')}}'::text[])`
const gone = (name: string, more = ''): Bite => async (q, orgId, userId, n) => (await q(`DELETE FROM ${quoted(name)} WHERE ctid IN (SELECT ctid FROM ${quoted(name)} WHERE "organizationId" = $1 AND "userId" = $2 ${more} LIMIT ${n}) AND "organizationId" = $1 AND "userId" = $2 RETURNING 1 AS x`, orgId, userId)).length

/** In the registers others read too, the person's name is taken out. The rows are work of the firm. */
const registerNames = (tables: Tables): Step[] => ([['CoworkerRegisterRow', 'byUserId'], ['CoworkerRegisterRow', 'changedByUserId'], ['CoworkerRegisterChange', 'byUserId'], ['CoworkerRegister', 'userId']] as const).filter(([table]) => tables.has(table)).map(([table, column]) => ({
  name: `names in ${table} ${column}`, go: async (q, orgId, userId, n) => (await q(`UPDATE ${quoted(table)} SET ${quoted(column)} = '' WHERE ctid IN (SELECT ctid FROM ${quoted(table)} WHERE "organizationId" = $1 AND ${quoted(column)} = $2 LIMIT ${n}) AND "organizationId" = $1 RETURNING 1 AS x`, orgId, userId)).length,
}))

export class PersonWipe {
  private readonly now: () => Date
  constructor(private readonly cfg: WipeConfig) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** One person further, as far as it goes. True when something was done. */
  async runOne(): Promise<boolean> {
    const [l] = await this.cfg.db.tx((q) => q<{ id: string; organizationId: string; userId: string; stuck: string | null }>(
      `SELECT l."id", l."organizationId", l."userId", l."stuck" FROM "CoworkerLeaving" l WHERE l."kind" = 'person' AND l."status" = 'doing'
         AND NOT EXISTS (SELECT 1 FROM "CoworkerHold" h WHERE l."stuck" = 'on-hold' AND h."organizationId" = l."organizationId" AND h."endedAt" IS NULL AND (h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" = l."userId")))
         AND NOT EXISTS (SELECT 1 FROM "CoworkerLeaving" f WHERE f."organizationId" = l."organizationId" AND f."kind" = 'firm' AND f."status" IN ('exporting','ready','deleting')) ORDER BY l."askedAt", l."id" LIMIT 1`))
    if (!l) return false
    await this.wipe(l.id, l.organizationId, l.userId)
    return true
  }

  private async wipe(id: string, orgId: string, userId: string): Promise<void> {
    const tables = await this.cfg.db.tx(presentTables)
    for (const s of this.steps(tables)) {
      const n = this.cfg.bite ?? BITE
      for (let did = n; did > 0; ) {
        const r = await this.cfg.db.tx(async (q) => {
          await holdsFast(q, orgId)
          if (await onHold(q, orgId, { userId })) { await q(`UPDATE "CoworkerLeaving" SET "stuck" = 'on-hold' WHERE "id" = $1`, id); return null }
          const took = await s.go(q, orgId, userId, n)
          if (took > 0) await q(`UPDATE "CoworkerLeaving" SET "stuck" = NULL, "counts" = jsonb_set("counts", ARRAY[$2], to_jsonb(COALESCE(("counts"->>$2)::int, 0) + $3::int)) WHERE "id" = $1`, id, s.name, took)
          return took
        })
        if (r === null) return
        did = r
      }
    }
    await this.cfg.db.tx(async (q) => {
      const [l] = await q<{ counts: Record<string, number> }>(`UPDATE "CoworkerLeaving" SET "status" = 'done', "stuck" = NULL, "doneAt" = $2::timestamptz WHERE "id" = $1 AND "status" = 'doing' RETURNING "counts"`, id, this.now().toISOString())
      if (l) await appendRecord(q, { orgId, event: 'person-cleared', actorId: 'gate', summary: `private things of someone who left were deleted: ${l.counts.notes ?? 0} notes, ${l.counts.coworkers ?? 0} own coworkers, ${Object.entries(l.counts).filter(([k]) => k !== 'notes' && k !== 'coworkers').reduce((a, [, v]) => a + v, 0)} other rows` }, this.now())
    })
  }

  private steps(tables: Tables): Step[] {
    // Also what they never passed on to who decides: nobody else knows of it.
    const THEIRS_ALONE = `("scope" = 'me' OR ("status" = 'proposed' AND NOT "passedOn"))`
    const { forget } = this.cfg
    const notes: Bite = forget ? async (q, orgId, userId) => {
      const [n] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND ${THEIRS_ALONE} ORDER BY "status" = 'old', "changedAt" DESC, "id" LIMIT 1`, orgId, userId)
      if (!n) return 0
      await forget(q, orgId, n.id, this.now())
      await q(`DELETE FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2`, orgId, n.id)
      return 1
    } : gone('CoworkerNote', `AND ${THEIRS_ALONE}`)
    return [
      { name: 'notes', go: notes },
      // Their own coworkers keep only a name, so old talks still say who did them.
      { name: 'coworkers', go: async (q, orgId, userId, n) => (await q(`UPDATE "CoworkerMate" SET "removedAt" = COALESCE("removedAt", $3::timestamptz), "does" = '-', "instructions" = '-', "firstTask" = NULL WHERE "id" IN (SELECT "id" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND ("removedAt" IS NULL OR "instructions" <> '-') LIMIT ${n}) AND "organizationId" = $1 AND "userId" = $2 RETURNING 1 AS x`, orgId, userId, this.now().toISOString())).length },
      ...here(tables, (r) => r.person === 'gone').map(([name]) => ({ name, go: gone(name) })),
      ...here(tables, (r) => r.person === 'mine').map(([name]) => ({ name, go: gone(name, `AND "scope" = 'me'`) })),
      { name: 'CoworkerOwnRule', go: gone('CoworkerOwnRule') },
      // Registers of a project or the firm stay with all their rows, but no longer say who it was.
      ...registerNames(tables),
      // Who wrote to them and what lies in their folders. Their other repeating jobs are work and stay in the list, ended.
      { name: 'watches of their own', go: gone('CoworkerSchedule', `AND "kind" IN ('folder','mail') AND "status" = 'ended'`) },
      { name: 'files in no talk', go: gone('CoworkerFile', 'AND "jobId" IS NULL') },
      // What coworkers were told from memory and from their own written ways of working, looked up in them, or thought while they had it before them. The work itself stays.
      { name: 'told from memory', go: async (q, orgId, userId, n) => (await q(`UPDATE "CoworkerJob" SET "remembered" = NULL, "shownBy" = NULL, "offered" = NULL, "books" = NULL, "registers" = NULL WHERE "organizationId" = $1 AND "id" IN (SELECT j."id" FROM "CoworkerJob" j WHERE ${ENDED} AND (j."remembered" IS NOT NULL OR j."shownBy" IS NOT NULL OR j."offered" IS NOT NULL OR j."books" IS NOT NULL OR j."registers" IS NOT NULL) LIMIT ${n}) RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'told later', go: async (q, orgId, userId, n) => (await q(`UPDATE "CoworkerMessage" SET "extra" = NULL WHERE "organizationId" = $1 AND "id" IN (SELECT m."id" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."id" = m."jobId" WHERE ${ENDED} AND m."organizationId" = $1 AND m."extra" IS NOT NULL LIMIT ${n}) RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'memory steps', go: async (q, orgId, userId, n) => (await q(`DELETE FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" IN (SELECT a."id" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" WHERE ${ENDED} AND a."organizationId" = $1 AND a."tool" IN ('memory','skills') LIMIT ${n}) RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'thoughts', go: async (q, orgId, userId, n) => (await q(`UPDATE "CoworkerModelCall" SET "answer" = NULL WHERE "organizationId" = $1 AND "id" IN (SELECT c."id" FROM "CoworkerModelCall" c JOIN "CoworkerJob" j ON j."id" = c."jobId" WHERE ${ENDED} AND c."organizationId" = $1 AND c."answer" IS NOT NULL LIMIT ${n}) RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'setups', go: async (q, orgId, userId, n) => (await q(`DELETE FROM "CoworkerJobSetup" WHERE ctid IN (SELECT s.ctid FROM "CoworkerJobSetup" s JOIN "CoworkerJob" j ON j."id" = s."jobId" WHERE ${ENDED} AND s."organizationId" = $1 LIMIT ${n}) AND "organizationId" = $1 RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'orders', go: async (q, orgId, userId, n) => (await q(`DELETE FROM "CoworkerCommand" WHERE "id" IN (SELECT "id" FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" NOT IN ('ready','sent','going') LIMIT ${n}) AND "organizationId" = $1 AND "userId" = $2 RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'what others sent', go: async (q, orgId, userId, n) => (await q(`UPDATE "CoworkerCall" SET "body" = NULL WHERE "organizationId" = $1 AND "userId" = $2 AND "id" IN (SELECT "id" FROM "CoworkerCall" WHERE "organizationId" = $1 AND "userId" = $2 AND "body" IS NOT NULL LIMIT ${n}) RETURNING 1 AS x`, orgId, userId)).length },
      { name: 'bells', go: async (q, orgId, userId, n) => ((await hasBell(q)) ? (await q(`DELETE FROM "Notification" WHERE "id" IN (SELECT "id" FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" LIKE '/dashboard/coworkers%' LIMIT ${n}) AND "organizationId" = $1 AND "userId" = $2 RETURNING 1 AS x`, orgId, userId)).length : 0) },
    ]
  }
}
