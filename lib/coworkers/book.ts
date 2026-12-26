/**
 * The book: a small list outside the database of what was taken away for good. When an older copy of the database is put
 * back, everything deleted since then is in it again. The book is not, so the same things can be taken away once more. It
 * holds random names only, never a word. It also holds a number that grows every half minute, here and in the database: when
 * the book is further than the database, a copy was put back, and nobody has to remember to say so.
 */
import type { CoworkerDb, Query } from './db'

export const GONE_KINDS = ['job', 'steps', 'file', 'note', 'schedule', 'schedule-end', 'mate', 'passkey', 'plugin', 'caller', 'switch-off', 'switch-on', 'hold-on', 'hold-off', 'person', 'firm', 'register', 'register-row', 'recipe'] as const
export type GoneKind = (typeof GONE_KINDS)[number]
export interface GoneLine { beat: number; no: number; /** To the millionth of a second, so the same line is found again. */ at: string; org: string; kind: GoneKind; ref: string }
/** The last line of a firm's record at some hour. After a restore it says how much of the record is missing. */
export interface Head { org: string; seq: number; hash: string; at: string }

export interface Book {
  /** Null: this book was never written in. */
  beat(): Promise<number | null>
  setBeat(n: number): Promise<void>
  /** Only when this has ended well are the lines safe. */
  add(lines: readonly GoneLine[]): Promise<void>
  /** In the order in which they were written. `unreadable`: lines that a crash cut off. */
  gone(fromBeat: number): Promise<{ lines: GoneLine[]; unreadable: number }>
  addHeads(heads: readonly Head[]): Promise<void>
  head(orgId: string): Promise<Head | null>
  /** Whole months in which nothing is younger than this. */
  clean(before: Date): Promise<void>
}

/** No copy of the database may be kept longer than this: what was deleted before could come back. */
export const BOOK_DAYS = 400
const LINES_AT_ONCE = 500
const HOUR_MS = 3_600_000

export type Stage = 'stop' | 'again' | 'tell'
export interface FirmPlace { cards: number; unsure: number; links: number; jobs: number; again: number; left: number }
export interface Place {
  stage: Stage
  /** The number in the copy, and when that was: about the time the copy is from. */
  from: number; seen: string | null
  upTo: number | null
  /** The book was not there, so nobody knows what was deleted since. */
  lost: boolean
  org?: string; line?: number; unreadable?: number
  firms: Record<string, FirmPlace>
}
export interface Beat { beat: number; beatAt: Date | null; restoreAt: Date | null; restorePlace: Place }

export async function beatOf(q: Query, lock = false): Promise<Beat> {
  await q(`INSERT INTO "CoworkerBeat" ("one","beat") VALUES (true, 0) ON CONFLICT DO NOTHING`)
  const [b] = await q<Omit<Beat, 'beat'> & { beat: bigint }>(`SELECT "beat","beatAt","restoreAt","restorePlace" FROM "CoworkerBeat" ${lock ? 'FOR UPDATE' : ''}`)
  return { ...b!, beat: Number(b!.beat) }
}
/** While an older copy is being put right nobody may change anything. */
export const isRestoring = async (q: Query): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerBeat" WHERE "restoreAt" IS NOT NULL`)).length > 0

export class Bookkeeper {
  /** The highest number this program has seen in the database. A lower one means that a copy was put back under it. */
  private known = 0
  private headsAt = 0
  private cleanedAt = 0
  private readonly heads = new Map<string, number>()
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; book: Book; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** Was an older copy put back? Then this is written down in the same moment. `said`: the owner says so. */
  async look(said = false, waited = false): Promise<boolean> {
    const inBook = await this.cfg.book.beat()
    const back = await this.cfg.db.tx(async (q) => {
      const b = await beatOf(q, true)
      if (b.restoreAt) return true
      const lost = inBook === null && b.beat > 0
      if (lost && !said && !waited) return null
      if (!said && !lost && (inBook ?? 0) <= b.beat) { this.known = b.beat; return false }
      const place: Place = { stage: 'stop', from: b.beat, seen: b.beatAt?.toISOString() ?? null, upTo: inBook, lost, firms: {} }
      await q(`UPDATE "CoworkerBeat" SET "restoreAt" = $1::timestamptz, "restorePlace" = $2::jsonb`, new Date(this.now()).toISOString(), JSON.stringify(place))
      return true
    })
    if (back !== null) return back
    // Either the book is lost, or another worker starts this very moment: that one counts in the database first and writes
    // the book right after. So the book is given two seconds to come before anybody's jobs are held up.
    for (let i = 0; i < 8 && (await this.cfg.book.beat()) === null; i++) await new Promise((r) => setTimeout(r, 250))
    return this.look(said, true)
  }

  /** May anything run? Asked before every job and every step that a person said yes to. */
  mayWork(): Promise<boolean> {
    return this.cfg.db.tx(async (q) => (await q(`SELECT 1 AS x FROM "CoworkerBeat" WHERE "restoreAt" IS NULL AND "beat" >= $1::bigint`, this.known)).length === 1)
  }

  /** One further, and what is new goes into the book. False: a copy was put back, nothing was written. */
  async beat(): Promise<boolean> {
    const at = new Date(this.now()).toISOString()
    const [b] = await this.cfg.db.tx((q) => q<{ beat: bigint }>(`UPDATE "CoworkerBeat" SET "beat" = "beat" + 1, "beatAt" = $1::timestamptz WHERE "restoreAt" IS NULL AND "beat" >= $2::bigint RETURNING "beat"`, at, this.known))
    if (!b) return !(await this.look())
    const n = Number(b.beat)
    for (;;) {
      // By their own mark, not by their number: a step that took long can still add a line with a smaller number.
      const rows = await this.cfg.db.tx((q) => q<Omit<GoneLine, 'beat' | 'no'> & { no: bigint }>(`SELECT "no", ("at" AT TIME ZONE 'UTC')::text AS "at", "organizationId" AS "org", "kind", "ref" FROM "CoworkerGone" WHERE "bookedAt" IS NULL ORDER BY "no" LIMIT ${LINES_AT_ONCE}`))
      if (rows.length === 0) break
      await this.cfg.book.add(rows.map((r) => ({ beat: n, no: Number(r.no), at: r.at, org: r.org, kind: r.kind, ref: r.ref })))
      // Cut off here, the same lines are written twice. Taking something away twice is no harm.
      await this.cfg.db.tx((q) => q(`UPDATE "CoworkerGone" SET "bookedAt" = $2::timestamptz WHERE "no" = ANY($1::bigint[])`, rows.map((r) => Number(r.no)), at))
    }
    await this.cfg.book.setBeat(n)
    this.known = n
    if (this.now() - this.headsAt >= HOUR_MS) { this.headsAt = this.now(); await this.writeHeads(at) }
    if (this.now() - this.cleanedAt >= 24 * HOUR_MS) { this.cleanedAt = this.now(); await this.clean() }
    return true
  }

  private async writeHeads(at: string): Promise<void> {
    const rows = await this.cfg.db.tx((q) => q<{ org: string; seq: bigint; hash: string }>(
      `SELECT f."org", r."seq", r."hash" FROM (SELECT DISTINCT "organizationId" AS "org" FROM "CoworkerRecord") f JOIN LATERAL (SELECT "seq","hash" FROM "CoworkerRecord" WHERE "organizationId" = f."org" ORDER BY "seq" DESC LIMIT 1) r ON true`))
    const fresh = rows.map((r) => ({ org: r.org, seq: Number(r.seq), hash: r.hash, at })).filter((h) => this.heads.get(h.org) !== h.seq)
    if (fresh.length === 0) return
    await this.cfg.book.addHeads(fresh)
    for (const h of fresh) this.heads.set(h.org, h.seq)
  }

  private async clean(): Promise<void> {
    const before = new Date(this.now() - BOOK_DAYS * 24 * HOUR_MS)
    await this.cfg.book.clean(before)
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerGone" WHERE "no" IN (SELECT "no" FROM "CoworkerGone" WHERE "bookedAt" < $1::timestamptz ORDER BY "no" LIMIT 5000)`, before.toISOString()))
  }
}

/** A book in memory, for tests and for trying things out. */
export function bookInMemory(): Book & { lines: GoneLine[]; heads: Head[]; n: number | null } {
  const b = {
    lines: [] as GoneLine[], heads: [] as Head[], n: null as number | null,
    beat: async () => b.n, setBeat: async (n: number) => { b.n = n },
    add: async (l: readonly GoneLine[]) => { b.lines = [...b.lines, ...l] },
    gone: async (from: number) => ({ lines: b.lines.filter((l) => l.beat >= from), unreadable: 0 }),
    addHeads: async (h: readonly Head[]) => { b.heads = [...b.heads, ...h] }, head: async (org: string) => b.heads.filter((h) => h.org === org).at(-1) ?? null,
    clean: async () => {},
  }
  return b
}
