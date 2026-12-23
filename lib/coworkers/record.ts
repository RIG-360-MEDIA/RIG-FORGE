/**
 * The record: what was asked, allowed, blocked, started and finished. One hash chain per firm, so a changed,
 * missing or reordered row shows. The caller's transaction must also hold the thing being recorded: if the
 * record cannot be written, the action does not happen.
 */
import { canonicalJson, sha256Hex } from './canonical'
import type { Query } from './db'

export interface RecordEntry {
  orgId: string
  event: string
  jobId?: string | null
  actionId?: string | null
  actorId: string
  summary: string
  contentHash?: string | null
}

export interface RecordRow {
  organizationId: string
  seq: bigint | number
  at: Date
  event: string
  jobId: string | null
  actionId: string | null
  actorId: string
  summary: string
  contentHash: string | null
  prevHash: string
  hash: string
}

export const FIRST_HASH = '0'.repeat(64)
const MAX_SUMMARY = 500

/** Cuts by whole characters and drops half ones, which the database cannot store. */
export function cutText(text: string, max: number): string {
  const whole = text.replace(/\p{Cs}/gu, '\uFFFD')
  return whole.length <= max ? whole : [...whole].reduce<{ s: string; full: boolean }>((a, c) => (a.full || a.s.length + c.length > max ? { ...a, full: true } : { s: a.s + c, full: false }), { s: '', full: false }).s
}

/** Long digit runs, emails and secrets are cut from the short text; the content hash still proves what it was. */
export function redact(text: string): string {
  const short = text
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\b(sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}/g, '[key]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[id]')
    .replace(/(?<![\w])(?:\d[ -]?){9,}\d(?![\w])/g, '[number]')
    .replace(/([\w.+-]{1,2})[\w.+-]*@([\w-]+(?:\.[\w-]+)+)/g, '$1…@$2')
  return short.length > MAX_SUMMARY ? `${cutText(short, MAX_SUMMARY - 2)}…` : cutText(short, MAX_SUMMARY)
}

function rowHash(r: Omit<RecordRow, 'hash'>): string {
  return sha256Hex(
    canonicalJson({
      organizationId: r.organizationId, seq: Number(r.seq), at: r.at.toISOString(), event: r.event, jobId: r.jobId,
      actionId: r.actionId, actorId: r.actorId, summary: r.summary, contentHash: r.contentHash, prevHash: r.prevHash,
    }),
  )
}

export async function appendRecord(q: Query, e: RecordEntry, now: Date): Promise<{ seq: number; hash: string }> {
  // One writer at a time per firm, held until the transaction ends, so the chain cannot fork.
  await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7201))::text`, `coworker-record:${e.orgId}`)
  const [last] = await q<{ seq: bigint; hash: string }>(
    `SELECT "seq", "hash" FROM "CoworkerRecord" WHERE "organizationId" = $1 ORDER BY "seq" DESC LIMIT 1`, e.orgId,
  )
  const row: Omit<RecordRow, 'hash'> = {
    organizationId: e.orgId, seq: last ? Number(last.seq) + 1 : 1, at: now, event: e.event, jobId: e.jobId ?? null,
    actionId: e.actionId ?? null, actorId: e.actorId, summary: redact(e.summary), contentHash: e.contentHash ?? null,
    prevHash: last?.hash ?? FIRST_HASH,
  }
  const hash = rowHash(row)
  await q(
    `INSERT INTO "CoworkerRecord" ("organizationId","seq","at","event","jobId","actionId","actorId","summary","contentHash","prevHash","hash")
     VALUES ($1,$2::bigint,$3::timestamptz,$4,$5,$6,$7,$8,$9,$10,$11)`,
    row.organizationId, Number(row.seq), row.at.toISOString(), row.event, row.jobId, row.actionId, row.actorId, row.summary,
    row.contentHash, row.prevHash, hash,
  )
  return { seq: Number(row.seq), hash }
}

export type ChainCheck = { ok: true; rows: number; head: string } | { ok: false; brokenAt: number; why: 'gap' | 'link' | 'content' | 'anchor' }

/**
 * Re-computes a firm's chain. `anchor` is a fingerprint kept somewhere else: without it, someone who can edit
 * the database could rewrite the whole chain or cut its end without a trace.
 */
export function checkChain(rows: readonly RecordRow[], anchor?: { seq: number; hash: string }, /** Read in parts: where the last part ended. */ after = { seq: 0, hash: FIRST_HASH }): ChainCheck {
  let prev = after.hash
  for (const [i, r] of rows.entries()) {
    const place = after.seq + i + 1
    if (Number(r.seq) !== place) return { ok: false, brokenAt: place, why: 'gap' }
    if (r.prevHash !== prev) return { ok: false, brokenAt: place, why: 'link' }
    if (rowHash(r) !== r.hash) return { ok: false, brokenAt: place, why: 'content' }
    prev = r.hash
  }
  if (anchor && rows[anchor.seq - 1]?.hash !== anchor.hash) return { ok: false, brokenAt: anchor.seq, why: 'anchor' }
  return { ok: true, rows: rows.length, head: prev }
}
