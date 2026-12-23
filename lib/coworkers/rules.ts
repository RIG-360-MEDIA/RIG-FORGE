/**
 * "For this, a senior must say yes": the one kind of rule an admin can write on the page. It only ever makes things
 * stricter. While it is written, the page shows what it would have done with the firm's last actions, worked out with the
 * same function the gate uses. Rules that let something through without asking are not offered here.
 */
import { randomUUID } from 'node:crypto'

import type { Approvals, StepUpAnswer } from './approvals'
import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { decide } from './policy'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { ACTIONS, actionName } from './visible'

export interface RuleAsk { tool: string; action: string; /** Null: everyone. */ userId: string | null; seniorUserId: string }
export interface RuleView { id: string; hash: string; what: string; person: string | null; senior: string; kind: 'senior' | 'allow'; until: Date | null }
export type RuleFailure = 'not-allowed' | 'not-found' | 'check-failed' | 'content-changed' | 'already-there'
export interface Tried { looked: number; asks: number; new: number; examples: Array<{ at: Date; who: string }>; shown: { id: string; hash: string } }

const LAST = 400
const hash = (v: unknown): string => sha256Hex(canonicalJson(v))
const newRule = (who: Person, r: RuleAsk): { id: string; hash: string } => ({ id: 'rule:new', hash: hash({ v: 1, org: who.orgId, by: who.userId, tool: r.tool, action: r.action, userId: r.userId, seniorUserId: r.seniorUserId }) })
const known = (r: RuleAsk): boolean => Object.hasOwn(ACTIONS, `${r.tool}.${r.action}`)
const works = async (q: Query, orgId: string, id: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = $2 AND "isActive"`, orgId, id)).length === 1

/** Reads only. The last actions of the firm go through `decide` once as they were and once with the new rule. */
export async function tryRule(db: CoworkerDb, who: Person, r: RuleAsk): Promise<{ ok: true; tried: Tried } | { ok: false; why: RuleFailure }> {
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
    if (!known(r) || !(await works(q, who.orgId, r.seniorUserId)) || (r.userId !== null && !(await works(q, who.orgId, r.userId)))) return { ok: false as const, why: 'not-found' as const }
    const rows = await q<{ tool: string; action: string; risk: 'R' | 'D' | 'C' | 'S' | 'X'; status: string; reason: string | null; seniorUserId: string | null; createdAt: Date; userId: string; name: string | null }>(
      `SELECT a."tool", a."action", a."risk", a."status", a."reason", a."seniorUserId", a."createdAt", j."userId", (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "name"
       FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."tool" NOT IN ('plan','results','team','person') ORDER BY a."createdAt" DESC, a."id" DESC LIMIT ${LAST}`, who.orgId)
    const hit = rows.filter((a) => {
      // Refused stays refused, whoever is asked. A senior is never asked about their own job.
      if (a.status === 'refused' || a.tool !== r.tool || a.action !== r.action || (r.userId !== null && a.userId !== r.userId) || a.userId === r.seniorUserId) return false
      const d = decide({ risk: a.risk, refusal: null, label: 'work', sawOutsideText: false, outsideFirm: false, unknownOutgoing: 0, unknownPlaces: 0, allowRule: a.reason === 'allow-rule', repeat: a.reason === 'repeat', seniorUserId: r.seniorUserId })
      return d.kind === 'ask' && d.seniorUserId === r.seniorUserId
    })
    const fresh = hit.filter((a) => a.seniorUserId !== r.seniorUserId)
    return { ok: true as const, tried: { looked: rows.length, asks: hit.length, new: fresh.length, examples: fresh.slice(0, 3).map((a) => ({ at: a.createdAt, who: a.name ?? 'Someone who left' })), shown: newRule(who, r) } }
  })
}

export async function addRule(db: CoworkerDb, approvals: Approvals, who: Person, r: RuleAsk, check?: StepUpAnswer, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; why: RuleFailure }> {
  const tried = await tryRule(db, who, r)
  if (!tried.ok) return tried
  if (!(await approvals.confirm(who.orgId, who.userId, [tried.tried.shown], check))) return { ok: false, why: 'check-failed' }
  return db.tx(async (q) => {
    await q(`SELECT pg_advisory_xact_lock(7210, hashtext($1))::text`, who.orgId)
    if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
    // The gate uses the first rule that fits, so two for the same thing would leave one without effect.
    const same = await q(`SELECT 1 AS x FROM "CoworkerRule" WHERE "organizationId" = $1 AND "kind" = 'senior' AND "tool" = $2 AND "action" = $3 AND "userId" IS NOT DISTINCT FROM $4 AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > $5::timestamptz)`, who.orgId, r.tool, r.action, r.userId, now.toISOString())
    if (same.length > 0) return { ok: false as const, why: 'already-there' as const }
    const id = randomUUID()
    await q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","seniorUserId","createdBy") VALUES ($1,$2,'senior',$3,$4,$5,$6,$7)`, id, who.orgId, r.tool, r.action, r.userId, r.seniorUserId, who.userId)
    await appendRecord(q, { orgId: who.orgId, event: 'rule-made', jobId: null, actorId: who.userId, summary: `${r.tool}.${r.action} needs a senior` }, now)
    return { ok: true as const, id }
  })
}

interface RuleDb { id: string; kind: 'senior' | 'allow'; tool: string; action: string; userId: string | null; seniorUserId: string | null; expiresAt: Date | null; person: string | null; senior: string | null }
const ruleHash = (orgId: string, r: RuleDb): string => hash({ v: 1, org: orgId, id: r.id, kind: r.kind, tool: r.tool, action: r.action, userId: r.userId, seniorUserId: r.seniorUserId })
const live = (q: Query, orgId: string, now: Date): Promise<RuleDb[]> => q<RuleDb>(
  `SELECT r.*, (SELECT u."name" FROM "User" u WHERE u."id" = r."userId" AND u."organizationId" = $1) AS "person", (SELECT u."name" FROM "User" u WHERE u."id" = r."seniorUserId" AND u."organizationId" = $1) AS "senior"
   FROM "CoworkerRule" r WHERE r."organizationId" = $1 AND r."revokedAt" IS NULL AND (r."expiresAt" IS NULL OR r."expiresAt" > $2::timestamptz) ORDER BY r."tool", r."action", r."id"`, orgId, now.toISOString())

export async function rulesOf(db: CoworkerDb, who: Person, now = new Date()): Promise<{ rules: RuleView[]; actions: Array<{ id: string; name: string }>; people: Array<{ id: string; name: string }> } | null> {
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return null
    const people = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name", "id" LIMIT 500`, who.orgId)
    return {
      rules: (await live(q, who.orgId, now)).map((r) => ({ id: r.id, hash: ruleHash(who.orgId, r), kind: r.kind, what: actionName(r.tool, r.action), person: r.userId === null ? null : r.person ?? 'Someone who left', senior: r.senior ?? 'Someone who left', until: r.expiresAt })),
      actions: Object.entries(ACTIONS).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), people,
    }
  })
}

/** A standing yes can be ended at once. Ending a senior's say loosens something, so it needs a device check. */
export async function endRule(db: CoworkerDb, approvals: Approvals, who: Person, id: string, shownHash: string, check?: StepUpAnswer, now = new Date()): Promise<{ ok: true } | { ok: false; why: RuleFailure }> {
  const found = await db.tx(async (q) => ((await isAdmin(q, who)) ? (await live(q, who.orgId, now)).find((r) => r.id === id) ?? null : 'no' as const))
  if (found === 'no') return { ok: false, why: 'not-allowed' }
  if (!found) return { ok: false, why: 'not-found' }
  if (ruleHash(who.orgId, found) !== shownHash) return { ok: false, why: 'content-changed' }
  if (found.kind === 'senior' && !(await approvals.confirm(who.orgId, who.userId, [{ id: `rule:${id}`, hash: shownHash }], check))) return { ok: false, why: 'check-failed' }
  return db.tx(async (q) => {
    const gone = (await isAdmin(q, who)) ? await q(`UPDATE "CoworkerRule" SET "revokedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "revokedAt" IS NULL RETURNING "id"`, who.orgId, id, now.toISOString()) : []
    if (gone.length === 0) return { ok: false as const, why: 'not-found' as const }
    await appendRecord(q, { orgId: who.orgId, event: 'rule-ended', jobId: null, actorId: who.userId, summary: `${found.tool}.${found.action}` }, now)
    return { ok: true as const }
  })
}
