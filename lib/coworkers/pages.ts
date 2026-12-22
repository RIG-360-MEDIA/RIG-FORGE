/**
 * Watching a page (T05): keeps what a public page said, for one person, and tells what is new at the next look.
 * Kept text is only ever compared by code. A look whose job did not finish does not count: its news is told again.
 */
import { sha256Hex } from './canonical'
import type { CoworkerDb } from './db'
import type { Opened } from './open-page'

interface Copy { lines: string[]; links: string[] }
export interface PageNews {
  first: boolean
  lastLook: string | null
  added: string[]
  gone: string[]
  newLinks: Array<{ text: string; address: string }>
  /** The page is far shorter than its copy: it may not have loaded. */
  short: boolean
}
interface PageRow { now: Copy; before: Copy | null; beforeAt: Date | null; jobId: string; lookedAt: Date; shortSince: Date | null; finished: boolean }

const KEEP_DAYS = 90
const MAX_PAGES = 200
const MAX_LINES = 20_000
const SHORT_FOR_MS = 2 * 86_400_000
/** A visitor number in an address changes at every visit and is no news. */
const plainLink = (a: string): string => a.replace(/;jsessionid=[^?#]*/i, '').replace(/([?&])(?:phpsessid|sid|sessionid|jsessionid)=[^&]*&?/gi, '$1').replace(/[?&]$/, '')
const copyOf = (p: Opened): Copy => ({
  lines: p.text.replace(/\0/g, '').split('\n').map((l) => l.replace(/ ?\[\d+\]/g, '').replace(/\s+/g, ' ').trim()).filter((l) => l !== '').slice(0, MAX_LINES),
  links: [...new Set(p.links.map((l) => plainLink(l.address)))],
})
const size = (c: Copy): number => c.lines.reduce((n, l) => n + l.length, 0)
/** Lines of `a` that `b` does not hold, counting repeats. Moved lines are no news. */
function only(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>()
  for (const l of b) left.set(l, (left.get(l) ?? 0) + 1)
  return a.filter((l) => { const n = left.get(l) ?? 0; if (n > 0) left.set(l, n - 1); return n === 0 })
}

export class Pages {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  look(who: { orgId: string; userId: string; jobId: string }, address: string, page: Opened): Promise<PageNews> {
    const at = new Date(this.now())
    const fresh = copyOf(page)
    const key = [who.orgId, who.userId, sha256Hex(address)] as const
    return this.cfg.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7))`, key.join('|'))
      const [row] = await q<PageRow>(
        `SELECT p."now", p."before", p."beforeAt", p."jobId", p."lookedAt", p."shortSince", COALESCE((SELECT j."status" = 'done' FROM "CoworkerJob" j WHERE j."id" = p."jobId" AND j."organizationId" = $1), true) AS "finished"
         FROM "CoworkerPage" p WHERE p."organizationId" = $1 AND p."userId" = $2 AND p."addressHash" = $3`, ...key)
      const counts = row !== undefined && row.finished && row.jobId !== who.jobId
      const base = row === undefined ? null : counts ? row.now : row.before
      const baseAt = row === undefined ? null : counts ? row.lookedAt : row.beforeAt
      const short = base !== null && size(base) > 200 && size(fresh) < size(base) * 0.3
      const since = short ? row!.shortSince ?? at : null
      if (short && at.getTime() - since!.getTime() < SHORT_FOR_MS) {
        await q(`UPDATE "CoworkerPage" SET "shortSince" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "addressHash" = $3`, ...key, since!.toISOString())
        return { first: false, lastLook: baseAt?.toISOString() ?? null, added: only(fresh.lines, base!.lines), gone: [], newLinks: [], short: true }
      }
      await q(
        `INSERT INTO "CoworkerPage" ("organizationId","userId","addressHash","address","now","before","beforeAt","jobId","lookedAt","shortSince")
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::timestamptz,$8,$9::timestamptz,NULL)
         ON CONFLICT ("organizationId","userId","addressHash") DO UPDATE SET "now" = $5::jsonb, "before" = $6::jsonb, "beforeAt" = $7::timestamptz, "jobId" = $8, "lookedAt" = $9::timestamptz, "shortSince" = NULL`,
        ...key, address, JSON.stringify(fresh), base === null ? null : JSON.stringify(base), baseAt?.toISOString() ?? null, who.jobId, at.toISOString())
      await q(
        `DELETE FROM "CoworkerPage" WHERE "organizationId" = $1 AND "userId" = $2 AND "addressHash" IN
           (SELECT "addressHash" FROM "CoworkerPage" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "lookedAt" DESC OFFSET ${MAX_PAGES})`, key[0], key[1])
      if (base === null) return { first: true, lastLook: null, added: [], gone: [], newLinks: [], short: false }
      const known = new Set(base.links)
      return {
        first: false, lastLook: baseAt!.toISOString(), added: only(fresh.lines, base.lines), gone: only(base.lines, fresh.lines),
        newLinks: page.links.filter((l) => !known.has(plainLink(l.address))), short: false,
      }
    })
  }

  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerPage" WHERE "lookedAt" < $1::timestamptz`, new Date(this.now() - KEEP_DAYS * 86_400_000).toISOString()))
  }
}
