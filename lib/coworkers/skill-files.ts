/**
 * Files that belong to a skill: a form, a letterhead, a sample. The person puts them there; the firm's only an admin. A
 * coworker takes a copy into its job, so the file of the skill itself never changes.
 */
import { createHash, randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { mayHoldMacros } from './file-kinds'
import { cleanName, keep, shortName, typeOf, type FileProblem, type JobPlace } from './files'
import type { Person } from './passkeys'
import { appendRecord } from './record'

export const MAX_SKILL_FILES = 5
export interface SkillFile { id: string; name: string; type: string; size: number; at: Date }

const ADMIN = `EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))`
const MAY_CHANGE = `s."organizationId" = $1 AND s."id" = $3 AND ((s."scope" = 'me' AND s."userId" = $2) OR (s."scope" = 'firm' AND ${ADMIN}))`
/** Files of the skill, or of the firm's skill of the same name when the person's own copy has none. */
const SEEN = `FROM "CoworkerSkillFile" f JOIN "CoworkerSkill" s ON s."id" = f."skillId" AND s."organizationId" = f."organizationId"
  WHERE f."organizationId" = $1 AND s."topic" = lower($3) AND (s."scope" = 'firm' OR s."userId" = $2)`

const own = async (q: Query, who: Person, skillId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerSkill" s WHERE ${MAY_CHANGE} FOR UPDATE`, who.orgId, who.userId, skillId)).length === 1

export type SkillFileFault = FileProblem | 'not-found' | 'has-macros'
/** The same name takes the place of the old file. */
export async function putSkillFile(db: CoworkerDb, who: Person, skillId: string, name: string, bytes: Buffer, now = new Date()): Promise<{ ok: true; file: SkillFile } | { ok: false; why: SkillFileFault }> {
  const t = typeOf(name, bytes)
  if ('why' in t) return { ok: false, why: t.why }
  // A form or letterhead that everybody uses holds no small programs, and it is one file, not a pack of them.
  if (mayHoldMacros(t.type)) return { ok: false, why: 'has-macros' }
  if (t.type === 'zip') return { ok: false, why: 'unknown-type' }
  const file: SkillFile = { id: randomUUID(), name: cleanName(name, t.type), type: t.type, size: bytes.length, at: now }
  return db.tx(async (q) => {
    if (!(await own(q, who, skillId))) return { ok: false as const, why: 'not-found' as const }
    await q(`DELETE FROM "CoworkerSkillFile" WHERE "organizationId" = $1 AND "skillId" = $2 AND lower("name") = lower($3)`, who.orgId, skillId, file.name)
    const have = await q(`SELECT 1 AS x FROM "CoworkerSkillFile" WHERE "organizationId" = $1 AND "skillId" = $2`, who.orgId, skillId)
    if (have.length >= MAX_SKILL_FILES) throw new Full()
    await q(`INSERT INTO "CoworkerSkillFile" ("id","organizationId","skillId","name","type","size","sha256","bytes","by","at") VALUES ($1,$2,$3,$4,$5,$6::int,$7,$8,$9,$10::timestamptz)`,
      file.id, who.orgId, skillId, file.name, file.type, file.size, createHash('sha256').update(bytes).digest('hex'), bytes, who.userId, now.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: 'skill-file-added', jobId: null, actorId: who.userId, summary: `${file.type}, ${file.size} bytes` }, now)
    return { ok: true as const, file }
  }).catch((e: unknown) => { if (e instanceof Full) return { ok: false as const, why: 'too-many-files' as const }; throw e })
}
/** Takes back what was done in the same step. */
class Full extends Error {}

/** A file from one of the person's own talks. */
export async function keepWithSkill(db: CoworkerDb, who: Person, skillId: string, fileId: string, now = new Date()): Promise<{ ok: true; file: SkillFile } | { ok: false; why: SkillFileFault }> {
  const [f] = await db.tx((q) => q<{ name: string; bytes: Buffer }>(`SELECT "name","bytes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND octet_length("bytes") > 0`, who.orgId, who.userId, fileId))
  return f ? putSkillFile(db, who, skillId, f.name, Buffer.from(f.bytes), now) : { ok: false, why: 'not-found' }
}

export async function dropSkillFile(q: Query, who: Person, skillId: string, id: string): Promise<boolean> {
  if (!(await own(q, who, skillId))) return false
  return (await q(`DELETE FROM "CoworkerSkillFile" WHERE "organizationId" = $1 AND "skillId" = $2 AND "id" = $3 RETURNING "id"`, who.orgId, skillId, id)).length === 1
}

/** By the skill's name, for whoever may use it. Their own come first; of one name only one is shown. */
export async function skillFiles(q: Query, who: Person, skillName: string): Promise<SkillFile[]> {
  return q<SkillFile>(`SELECT * FROM (SELECT DISTINCT ON (lower(f."name")) f."id", f."name", f."type", f."size", f."at" ${SEEN} ORDER BY lower(f."name"), (s."scope" = 'me') DESC) x ORDER BY "name", "id"`, who.orgId, who.userId, skillName)
}
/** For the person's own download. */
export async function skillFileBytes(q: Query, who: Person, skillName: string, id: string): Promise<{ name: string; bytes: Buffer } | null> {
  const [f] = await q<{ name: string; bytes: Buffer }>(`SELECT f."name", f."bytes" ${SEEN} AND f."id" = $4`, who.orgId, who.userId, skillName, id)
  return f ? { name: f.name, bytes: Buffer.from(f.bytes) } : null
}

/** A copy in the job. Done again after a restart, it finds the copy that is there. */
export async function takeSkillFile(db: CoworkerDb, at: JobPlace, skillName: string, fileName: string, now = new Date()): Promise<{ file: string; name: string } | FileProblem | 'no-such-file'> {
  const found = await db.tx(async (q) => {
    const all = await skillFiles(q, at, skillName)
    const f = all.find((x) => x.name.toLowerCase() === fileName.trim().toLowerCase())
    return f ? skillFileBytes(q, at, skillName, f.id) : null
  })
  if (!found) return 'no-such-file'
  const r = await keep(db, at, 'coworker', found.name, found.bytes, now)
  return r.ok ? { file: shortName(r.file), name: r.file.name } : r.why === 'no-such-job' ? 'no-such-file' : r.why
}
