/**
 * The record grows for ever unless old lines go. Only the oldest ones can, all up to one line, and the chain itself says so:
 * a new line holds the fingerprint of the last one that went. From there on every line is still checked as before, so nobody
 * can take a line out of the middle or shorten the record in silence. The database refuses every other deletion.
 */
import type { CoworkerDb, Query } from './db'
import { appendRecord, checkChain, FIRST_HASH, type ChainCheck, type RecordRow } from './record'

export const SHORTENED = 'record-shortened'
/** At most one such line a week, or the record would grow by being shortened. */
const AGAIN_AFTER_MS = 7 * 86_400_000
const PART = 5000

export interface RecordStart { seq: number; hash: string; at: Date }
export async function recordStart(q: Query, orgId: string): Promise<RecordStart | null> {
  const [s] = await q<{ seq: bigint; hash: string; at: Date }>(`SELECT "seq","hash","at" FROM "CoworkerRecordStart" WHERE "organizationId" = $1`, orgId)
  return s ? { seq: Number(s.seq), hash: s.hash, at: s.at } : null
}

/** Decides how far, writes it into the chain, and only then may lines go. `before`: lines from then on stay. Null: nothing to do. */
async function mark(q: Query, orgId: string, before: Date, now: Date): Promise<RecordStart | null> {
  // The same lock as a new line in the record takes: nothing is added while this looks.
  await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7201))::text`, `coworker-record:${orgId}`)
  const start = await recordStart(q, orgId)
  if (start && now.getTime() - start.at.getTime() < AGAIN_AFTER_MS) return start
  // The newest line always stays. So does everything from the first line of something that is held on purpose.
  const [to] = await q<{ seq: bigint | null }>(
    `SELECT LEAST(
       (SELECT max("seq") - 1 FROM "CoworkerRecord" WHERE "organizationId" = $1),
       (SELECT min("seq") - 1 FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" > $3::bigint AND "at" >= $2::timestamptz),
       (SELECT min(r."seq") - 1 FROM "CoworkerRecord" r JOIN "CoworkerHold" h ON h."organizationId" = $1 AND h."endedAt" IS NULL AND (h."scope" = 'firm' OR (h."scope" = 'job' AND h."target" = r."jobId")
          OR (h."scope" = 'person' AND (h."target" = r."actorId" OR EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = r."jobId" AND j."userId" = h."target"))))
        WHERE r."organizationId" = $1 AND r."seq" > $3::bigint)) AS "seq"`, orgId, before.toISOString(), start?.seq ?? 0)
  const seq = Number(to?.seq ?? 0)
  if (seq <= (start?.seq ?? 0)) return start
  const [last] = await q<{ hash: string }>(`SELECT "hash" FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" = $2::bigint`, orgId, seq)
  if (!last) return start
  await appendRecord(q, { orgId, event: SHORTENED, actorId: 'gate', summary: `lines ${(start?.seq ?? 0) + 1} to ${seq} were older than the firm keeps them`, contentHash: last.hash }, now)
  await q(
    `INSERT INTO "CoworkerRecordStart" ("organizationId","seq","hash","at") VALUES ($1,$2::bigint,$3,$4::timestamptz)
     ON CONFLICT ("organizationId") DO UPDATE SET "seq" = EXCLUDED."seq", "hash" = EXCLUDED."hash", "at" = EXCLUDED."at"`, orgId, seq, last.hash, now.toISOString())
  return { seq, hash: last.hash, at: now }
}

/** Takes the lines before the start away, a small bite at a time. Cut off in the middle, the next call goes on. `took` runs in the same step as each bite. */
export async function shortenRecord(db: CoworkerDb, orgId: string, before: Date, now: Date, o: { bite?: number; took?: (q: Query, n: number) => Promise<void> } = {}): Promise<number> {
  const start = await db.tx((q) => mark(q, orgId, before, now))
  if (!start) return 0
  for (let all = 0; ; ) {
    const n = await db.tx(async (q) => {
      const gone = await q(`DELETE FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" IN (SELECT "seq" FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" <= $2::bigint ORDER BY "seq" LIMIT $3::int) RETURNING "seq"`, orgId, start.seq, o.bite ?? 2000)
      if (gone.length > 0) await o.took?.(q, gone.length)
      return gone.length
    })
    if (n === 0) return all
    all += n
  }
}

/**
 * Works every link of the firm's chain out again, part by part, from where the record still is. `anchor`: a line whose
 * fingerprint was kept somewhere else, see book.ts.
 */
export async function firmChain(db: CoworkerDb, orgId: string, anchor?: { seq: number; hash: string }): Promise<ChainCheck> {
  for (let tries = 0; ; tries++) {
    const before = await db.tx((q) => recordStart(q, orgId))
    const c = await readChain(db, orgId, before, anchor)
    // It was shortened while this was reading: that is no fault.
    if (c.ok || tries === 2 || (await db.tx((q) => recordStart(q, orgId)))?.seq === before?.seq) return c
  }
}
async function readChain(db: CoworkerDb, orgId: string, start: RecordStart | null, anchor?: { seq: number; hash: string }): Promise<ChainCheck> {
  const first = start ? { seq: start.seq, hash: start.hash } : { seq: 0, hash: FIRST_HASH }
  let after = first
  let said = start === null
  let met = !anchor || anchor.seq <= first.seq
  for (;;) {
    const rows = await db.tx((q) => q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" > $2::bigint ORDER BY "seq" LIMIT ${PART}`, orgId, after.seq))
    const c = checkChain(rows, undefined, after)
    if (!c.ok) return c
    said ||= rows.some((r) => r.event === SHORTENED && r.contentHash === start?.hash)
    const kept = anchor && !met ? rows.find((r) => Number(r.seq) === anchor.seq) : undefined
    if (kept && kept.hash !== anchor?.hash) return { ok: false, brokenAt: anchor!.seq, why: 'anchor' }
    met ||= kept !== undefined
    after = { seq: after.seq + rows.length, hash: c.head }
    if (rows.length === PART) continue
    if (!said) return { ok: false, brokenAt: first.seq, why: 'anchor' }
    return met ? { ok: true, rows: after.seq - first.seq, head: after.hash } : { ok: false, brokenAt: after.seq + 1, why: 'anchor' }
  }
}
