/**
 * The names and words a person is likely to say (PJ3): their own list, the firm's list, the projects they may see with
 * their clients, and the people of the firm. Never a project or a client this person may not see.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { projectsOf } from './start'

const MOST_OWN = 200
const MOST_FIRM = 500
export interface VoiceWord { id: string; word: string; whole: boolean }
export type WordResult = { ok: true; id: string } | { ok: false; why: 'not-a-word' | 'too-many-words' | 'admins-only' }

const isAdmin = async (q: Query, who: Person): Promise<boolean> =>
  (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 1

export function voiceWords(db: CoworkerDb, who: Person): Promise<VoiceWord[]> {
  return db.tx((q) => q<VoiceWord>(`SELECT "id", "word", "userId" = '' AS "whole" FROM "CoworkerWord" WHERE "organizationId" = $1 AND "userId" IN ('', $2) ORDER BY lower("word"), "id"`, who.orgId, who.userId))
}

/** `whole`: for the whole firm. Only an admin can do that, because it touches what everyone's speech is written as. */
export async function addVoiceWord(db: CoworkerDb, who: Person, raw: string, whole: boolean, now = new Date()): Promise<WordResult> {
  const word = noHidden(raw).replace(/\s+/g, ' ').trim()
  if (word.length < 2 || word.length > 60 || !/^[\p{L}\p{M}][\p{L}\p{M}\p{N} .'’&-]*$/u.test(word) || word.split(' ').length > 5) return { ok: false, why: 'not-a-word' }
  return db.tx(async (q): Promise<WordResult> => {
    if (whole && !(await isAdmin(q, who))) return { ok: false, why: 'admins-only' }
    const user = whole ? '' : who.userId
    await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\nwords\n${user}`)
    const [had] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerWord" WHERE "organizationId" = $1 AND "userId" = $2 AND lower("word") = lower($3)`, who.orgId, user, word)
    if (had) return { ok: true, id: had.id }
    const [{ n = 0 } = {}] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerWord" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, user)
    if (n >= (whole ? MOST_FIRM : MOST_OWN)) return { ok: false, why: 'too-many-words' }
    const id = randomUUID()
    await q(`INSERT INTO "CoworkerWord" ("id","organizationId","userId","word","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz)`, id, who.orgId, user, word, now.toISOString())
    return { ok: true, id }
  })
}

export function dropVoiceWord(db: CoworkerDb, who: Person, id: string): Promise<boolean> {
  return db.tx(async (q) => {
    const admin = await isAdmin(q, who)
    return (await q(`DELETE FROM "CoworkerWord" WHERE "organizationId" = $1 AND "id" = $2 AND ("userId" = $3 OR ("userId" = '' AND $4::boolean)) RETURNING "id"`, who.orgId, id, who.userId, admin)).length === 1
  })
}

/** The likeliest first: only so many fit into the hint of the speech program. */
export function spokenNames(db: CoworkerDb, who: Person): Promise<string[]> {
  return db.tx(async (q) => {
    const [here] = await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive"`, who.userId, who.orgId)
    if (!here) return []
    const words = await q<{ word: string }>(`SELECT "word" FROM "CoworkerWord" WHERE "organizationId" = $1 AND "userId" IN ('', $2) ORDER BY "userId" DESC, "createdAt" DESC, "id"`, who.orgId, who.userId)
    const projects = await projectsOf(q, who)
    const clients = await q<{ name: string }>(`SELECT DISTINCT c."name" FROM "Client" c JOIN "Project" p ON p."clientId" = c."id" AND p."organizationId" = $1 WHERE c."organizationId" = $1 AND c."isActive" AND p."id" = ANY($2::text[]) ORDER BY c."name"`, who.orgId, projects.map((p) => p.id))
    const people = await q<{ name: string }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name" LIMIT 500`, who.orgId)
    return [...new Set([...words.map((w) => w.word), ...projects.map((p) => p.name), ...clients.map((c) => c.name), ...people.map((p) => p.name)].map((n) => noHidden(n, ' ').replace(/\s+/g, ' ').trim()).filter((n) => n !== ''))]
  })
}
