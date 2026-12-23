/**
 * A new rule, tried on what really happened: the last 400 steps go once more through the same `decide` the gate uses, once
 * as they were and once with the rule. Reads only.
 */
import type { Query } from './db'
import { decide, type PolicyInput } from './policy'

export const LAST = 400
/** One step as it is stored. */
export interface Happened { id: string; tool: string; action: string; risk: PolicyInput['risk']; status: string; asked: boolean; seniorUserId: string | null; args: unknown; summary: string; createdAt: Date; userId: string; projectId: string | null }
export interface Trial { looked: number; /** Steps where the rule would have asked and Forge did not, or asked someone else. */ more: number; examples: Happened[] }

/**
 * Facts that lead `decide` to what was decided then. Of the real ones only the outcome is needed: a stricter rule looks at
 * nothing else. Null: it was refused, and stays refused with any rule.
 */
export function factsAgain(a: Pick<Happened, 'risk' | 'status' | 'asked' | 'seniorUserId'>): PolicyInput | null {
  if (a.status === 'refused') return null
  const outside = a.asked && (a.risk === 'R' || a.risk === 'D') && a.seniorUserId === null
  return { risk: a.risk, refusal: null, label: 'private', sawOutsideText: outside, outsideFirm: false, unknownOutgoing: outside ? 1 : 0, unknownPlaces: 0, allowRule: !a.asked, repeat: false, seniorUserId: a.seniorUserId, askFirst: false }
}

/** `userId` null: the whole firm, for an admin. `rule` says what the new rule changes for one step, or null when it does not fit. */
export async function tryOnLast(q: Query, whose: { orgId: string; userId: string | null }, rule: (a: Happened) => Partial<PolicyInput> | null): Promise<Trial> {
  const rows = await q<Happened>(
    `SELECT a."id", a."tool", a."action", a."risk", a."status", (a."expiresAt" IS NOT NULL) AS "asked", a."seniorUserId", a."args", a."summary", a."createdAt", j."userId", j."projectId"
     FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND ($2::text IS NULL OR j."userId" = $2) AND j."checkId" IS NULL AND a."tool" NOT IN ('plan','results','team','person') ORDER BY a."createdAt" DESC, a."id" DESC LIMIT ${LAST}`, whose.orgId, whose.userId)
  const more = rows.filter((a) => {
    const was = factsAgain(a)
    const change = was && rule(a)
    if (!was || !change) return false
    const [before, after] = [decide(was), decide({ ...was, ...change })]
    return after.kind === 'ask' && (before.kind !== 'ask' || before.seniorUserId !== after.seniorUserId)
  })
  return { looked: rows.length, more: more.length, examples: more.slice(0, 3) }
}
