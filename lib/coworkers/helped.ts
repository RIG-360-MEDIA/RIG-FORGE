/**
 * The person signed in for a helper, the helper told its lead only "the page is open", and the lead asked the person to
 * sign in once more. So the lead is told by Forge itself what the person did, and a second card to sign in at the same
 * site does not go out before a page there really asks for it again.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import { ours } from './planted'
import { hostOf } from './site-rest'
import { ONLY_PERSON_OPENS } from './words'

const SIGN_IN = /\b(?:sign|log)(?:ing|ging|ged|ed)?[ -]?(?:yourself |back )?(?:in|on)\b|\blog ?in\b|\bpasswords?\b|साइन|लॉग|पासवर्ड/iu
const ADDRESS = /https?:\/\/[^\s"'<>)\]]+/i
const siteIn = (args: unknown): string | null => {
  const { what, where } = (args ?? {}) as { what?: unknown; where?: unknown }
  for (const t of [where, what]) if (typeof t === 'string') { const m = ADDRESS.exec(t); if (m) return hostOf(m[0]) }
  return null
}

/** True when this asks the person to sign in where they already did, and nothing has asked for it since. */
export async function helpedAlready(q: Query, job: { organizationId: string; id: string }, tool: string, action: string, args: unknown): Promise<boolean> {
  if (tool !== 'person' || action !== 'help' || !SIGN_IN.test(String((args as { what?: unknown } | null)?.what ?? ''))) return false
  const did = await q<{ args: unknown; at: Date }>(
    `${JOB_FAMILY} SELECT a."args", a."finishedAt" AS at FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" = 'person' AND a."action" = 'help' AND a."status" = 'done' AND a."result"->>'done' = 'true'
       AND a."finishedAt" > COALESCE((SELECT max(m."createdAt") FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person'), '-infinity')
     ORDER BY a."finishedAt" DESC, a."id" DESC LIMIT 20`, job.organizationId, job.id)
  const wanted = siteIn(args)
  // Without an address on either side it can only be the same one: looking once more settles it.
  const same = did.find((d) => SIGN_IN.test(String((d.args as { what?: unknown } | null)?.what ?? '')) && (wanted === null || siteIn(d.args) === null || siteIn(d.args) === wanted))
  if (!same) return false
  const closed = await q<{ address: string | null }>(
    `${JOB_FAMILY} SELECT a."result"->>'address' AS address FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" = 'site' AND a."status" = 'done'
       AND a."finishedAt" >= $3::timestamptz AND a."result"->>'kind' = ANY($4::text[]) LIMIT 50`, job.organizationId, job.id, same.at.toISOString(), [...ONLY_PERSON_OPENS])
  return !closed.some((c) => wanted === null || hostOf(c.address ?? '') === wanted)
}

const THEY_DID = ours('The person has already done what this coworker asked of them, such as signing in. Do not ask them for it again. Have the page looked at and go on.')
const THEY_COULD_NOT = ours('This coworker asked the person to do something, and they said they cannot.')
/** For the lead, from the record and not from what the helper says. */
export async function whatPersonDid(q: Query, orgId: string, jobId: string): Promise<{ person: string } | Record<string, never>> {
  const [last] = await q<{ done: boolean }>(
    `SELECT "result"->>'done' = 'true' AS done FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'person' AND "action" = 'help' AND "status" = 'done' AND "result"->>'done' IS NOT NULL
     ORDER BY "finishedAt" DESC, "id" DESC LIMIT 1`, orgId, jobId)
  return last ? { person: last.done ? THEY_DID : THEY_COULD_NOT } : {}
}
