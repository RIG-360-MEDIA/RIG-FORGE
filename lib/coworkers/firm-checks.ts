/**
 * A firm's own checks of finished work: "always check EMD amount, validity and page numbers". Anyone may put one forward,
 * only an admin turns it on. This is the page's side; look-over.ts does the reading.
 */
import { randomUUID } from 'node:crypto'

import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { hasHidden } from './added-text'
import { LEVELS, stateWords, type CheckOutcome, type Level, type LookedOver, type ThingKind } from './look-over-words'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'

export interface CheckText { name: string; kinds: ThingKind[]; onlyFor: string | null; level: Level; text: string }
export interface CheckView extends CheckText { id: string; status: 'proposed' | 'on'; by: string; at: Date; /** What the page shows is what is accepted. */ hash: string; mine: boolean }
export type CheckFailure = 'not-allowed' | 'not-found' | 'content-changed' | 'holds-a-secret' | 'hidden-letters' | 'empty' | 'too-many-checks'
/** All of them go into one question to one reader, so there cannot be very many. */
const MOST_ON = 20
const MOST_PROPOSED = 50

type Row = CheckText & { id: string; organizationId: string; status: 'proposed' | 'on'; byUserId: string; createdAt: Date; byName?: string | null }
const hashOf = (r: CheckText & { id: string }): string => sha256Hex(canonicalJson({ v: 1, id: r.id, name: r.name, kinds: [...r.kinds].sort(), onlyFor: r.onlyFor, level: r.level, text: r.text }))

export interface LookView { id: string; kind: ThingKind; target: string; name: string; state: 'reading' | 'ready' | 'not-read'; words: string; at: Date | null; checks: CheckOutcome[]; /** For the message box: asks the coworker to put it right. Holds no words of the file. */ ask: string | null }

export class FirmChecks {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): string => new Date((this.cfg.now ?? Date.now)()).toISOString()

  async list(who: Person): Promise<{ checks: CheckView[]; isAdmin: boolean }> {
    return this.cfg.db.tx(async (q) => {
      const rows = await q<Row>(`SELECT c.*, (SELECT u."name" FROM "User" u WHERE u."id" = c."byUserId" AND u."organizationId" = $1) AS "byName" FROM "CoworkerFirmCheck" c WHERE c."organizationId" = $1 AND c."status" <> 'ended' ORDER BY c."status" DESC, c."createdAt", c."id"`, who.orgId)
      return { isAdmin: await isAdmin(q, who), checks: rows.map((r) => ({ id: r.id, name: r.name, kinds: r.kinds, onlyFor: r.onlyFor, level: r.level, text: r.text, status: r.status, by: r.byName ?? 'Someone who left', at: r.createdAt, hash: hashOf(r), mine: r.byUserId === who.userId })) }
    })
  }

  /** An admin's own is on at once. Anyone else's waits for an admin. To change one, write a new one and end the old. */
  async add(who: Person, c: CheckText): Promise<{ ok: true; id: string; status: 'proposed' | 'on' } | { ok: false; why: CheckFailure }> {
    const all = [c.name, c.onlyFor ?? '', c.text]
    if (c.name.trim() === '' || c.text.trim() === '' || c.kinds.length === 0) return { ok: false, why: 'empty' }
    if (all.some(hasHidden)) return { ok: false, why: 'hidden-letters' }
    if (all.some(holdsSecret)) return { ok: false, why: 'holds-a-secret' }
    return this.cfg.db.tx(async (q) => {
      await lock(q, who.orgId)
      const admin = await isAdmin(q, who)
      const status = admin ? 'on' as const : 'proposed' as const
      if ((await count(q, who.orgId, status)) >= (admin ? MOST_ON : MOST_PROPOSED)) return { ok: false as const, why: 'too-many-checks' as const }
      const id = randomUUID()
      await q(`INSERT INTO "CoworkerFirmCheck" ("id","organizationId","name","kinds","onlyFor","level","text","status","byUserId","createdAt","acceptedBy","acceptedAt") VALUES ($1,$2,$3,$4::text[],$5,$6,$7,$8,$9,$10::timestamptz,$11,$12::timestamptz)`,
        id, who.orgId, c.name.trim(), [...new Set(c.kinds)], c.onlyFor?.trim() || null, c.level, c.text.trim(), status, who.userId, this.now(), admin ? who.userId : null, admin ? this.now() : null)
      await appendRecord(q, { orgId: who.orgId, event: admin ? 'firm-check-on' : 'firm-check-proposed', jobId: null, actorId: who.userId, summary: c.name.trim() }, new Date(this.now()))
      return { ok: true as const, id, status }
    })
  }

  async accept(who: Person, id: string, shownHash: string): Promise<{ ok: true } | { ok: false; why: CheckFailure }> {
    return this.cfg.db.tx(async (q) => {
      await lock(q, who.orgId)
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      const [r] = await q<Row>(`SELECT * FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'proposed'`, who.orgId, id)
      if (!r) return { ok: false as const, why: 'not-found' as const }
      if (hashOf(r) !== shownHash) return { ok: false as const, why: 'content-changed' as const }
      if ((await count(q, who.orgId, 'on')) >= MOST_ON) return { ok: false as const, why: 'too-many-checks' as const }
      await q(`UPDATE "CoworkerFirmCheck" SET "status" = 'on', "acceptedBy" = $3, "acceptedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, who.userId, this.now())
      await appendRecord(q, { orgId: who.orgId, event: 'firm-check-on', jobId: null, actorId: who.userId, summary: r.name }, new Date(this.now()))
      return { ok: true as const }
    })
  }

  /** An admin ends any of them. Someone else may only take back what they put forward and nobody accepted yet. */
  async end(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: CheckFailure }> {
    return this.cfg.db.tx(async (q) => {
      const [r] = await q<{ name: string }>(`UPDATE "CoworkerFirmCheck" SET "status" = 'ended', "endedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" <> 'ended' AND ($5::boolean OR ("status" = 'proposed' AND "byUserId" = $3)) RETURNING "name"`, who.orgId, id, who.userId, this.now(), await isAdmin(q, who))
      if (!r) return { ok: false as const, why: 'not-found' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'firm-check-ended', jobId: null, actorId: who.userId, summary: r.name }, new Date(this.now()))
      return { ok: true as const }
    })
  }

  /** What the reader said about the finished work of this person's job. Nobody else sees it, not even an admin. */
  async looks(who: Person, jobId: string): Promise<LookView[]> {
    const rows = await this.cfg.db.tx((q) => q<{ id: string; kind: ThingKind; target: string; name: string; status: string; result: LookedOver | null; doneAt: Date | null }>(
      `SELECT "id","kind","target","name","status","result","doneAt" FROM "CoworkerLookOver" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 ORDER BY "startedAt", "id"`, who.orgId, who.userId, jobId))
    return rows.map((r) => {
      const said = r.status === 'done' ? r.result : null
      const checks = [...(said?.checks ?? [])].sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))
      return { id: r.id, kind: r.kind, target: r.target, name: r.name, state: !said ? 'reading' : said.why ? 'not-read' : 'ready', words: said ? stateWords(said) : 'It is being looked over now.', at: r.doneAt, checks, ask: askFor(r.name, r.kind, checks) }
    })
  }
}

/** Only the firm's own words and page numbers. A quote from a file must never turn into something the person said. */
function askFor(name: string, kind: ThingKind, checks: readonly CheckOutcome[]): string | null {
  const open = checks.filter((c) => c.state === 'faults' || c.state === 'missing')
  if (open.length === 0) return null
  const lines = open.map((c) => { const places = [...new Set(c.faults.map((f) => f.place).filter((p) => p !== null))]; return `- ${c.name}: ${c.text}${places.length > 0 ? ` (look at ${places.join(', ')})` : ''}` })
  return `Please look again at ${kind === 'answer' ? 'your answer' : `the file "${name}"`} and put right what does not fit our checks:\n${lines.join('\n')}`
}

const lock = (q: Query, orgId: string): Promise<unknown> => q(`SELECT pg_advisory_xact_lock(7263, hashtext($1))::text`, orgId)
const count = async (q: Query, orgId: string, status: string): Promise<number> => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "status" = $2`, orgId, status))[0]!.n
