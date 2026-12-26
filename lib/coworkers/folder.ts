/**
 * The lasting folder: what a person's coworkers keep from one job to the next, as on a computer of their own. A job works
 * with copies, so a file changed here later never changes what an earlier job read or sent. A job in a project sees the
 * files of that project and those of no project, never those of another one.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { cleanName, hashOf, typeOf, type FileProblem } from './files'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { mayWorkOn } from './start'

export const FOLDER = { many: 100, bytes: 50 * 1024 * 1024 } as const
export interface FolderFile { id: string; name: string; type: string; size: number; by: 'person' | 'coworker'; projectId: string | null; at: Date }
export type FolderFault = FileProblem | 'folder-full' | 'name-taken' | 'put-there-by-the-person' | 'no-such-project'
type Put = { ok: true; file: FolderFile; replaced: boolean } | { ok: false; why: FolderFault }

const COLUMNS = '"id","name","type","size","by","projectId","at"'
const SAME = `"organizationId" = $1 AND "userId" = $2 AND COALESCE("projectId",'') = COALESCE($3::text,'') AND lower("name") = lower($4)`

export interface Given { name: string; bytes: Buffer; projectId: string | null; /** Set when a coworker puts it there. */ step?: { id: string; jobId: string; replaces: boolean } }

/** A person's file takes the place of one with the same name. A coworker must say so, and never puts one over a file of the person. */
export async function putInFolder(q: Query, who: Person, g: Given, now: Date): Promise<Put> {
  const t = typeOf(g.name, g.bytes)
  if ('why' in t) return { ok: false, why: t.why }
  if (g.projectId && !(await mayWorkOn(q, who, g.projectId))) return { ok: false, why: 'no-such-project' }
  await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7204))::text`, `folder:${JSON.stringify([who.orgId, who.userId])}`)
  if (g.step) {
    const [done] = await q<FolderFile>(`SELECT ${COLUMNS} FROM "CoworkerFolderFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "stepId" = $3`, who.orgId, who.userId, g.step.id)
    if (done) return { ok: true, file: done, replaced: g.step.replaces }
  }
  const file: FolderFile = { id: randomUUID(), name: cleanName(g.name, t.type), type: t.type, size: g.bytes.length, by: g.step ? 'coworker' : 'person', projectId: g.projectId, at: now }
  const [old] = await q<{ id: string; by: string }>(`SELECT "id","by" FROM "CoworkerFolderFile" WHERE ${SAME}`, who.orgId, who.userId, g.projectId, file.name)
  if (old && g.step && old.by === 'person') return { ok: false, why: 'put-there-by-the-person' }
  if (old && g.step && !g.step.replaces) return { ok: false, why: 'name-taken' }
  const [have] = await q<{ n: number; size: number }>(`SELECT count(*)::int AS "n", COALESCE(sum("size"), 0)::int AS "size" FROM "CoworkerFolderFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" <> $3`, who.orgId, who.userId, old?.id ?? '')
  if (have!.n >= FOLDER.many || have!.size + file.size > FOLDER.bytes) return { ok: false, why: 'folder-full' }
  if (old) await q(`DELETE FROM "CoworkerFolderFile" WHERE "id" = $1`, old.id)
  await q(`INSERT INTO "CoworkerFolderFile" ("id","organizationId","userId","projectId","name","type","size","sha256","bytes","by","stepId","at") VALUES ($1,$2,$3,$4,$5,$6,$7::int,$8,$9,$10,$11,$12::timestamptz)`,
    file.id, who.orgId, who.userId, file.projectId, file.name, file.type, file.size, hashOf(g.bytes), g.bytes, file.by, g.step?.id ?? null, now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: old ? 'folder-file-replaced' : 'folder-file-added', jobId: g.step?.jobId ?? null, actorId: who.userId, summary: `${file.type}, ${file.size} bytes` }, now)
  return { ok: true, file, replaced: Boolean(old) }
}

/** `at`: only what a job in this project may see. Without it, everything of the person, for their own page. */
export const folderFiles = (q: Query, who: Person, at?: { projectId: string | null }): Promise<Array<FolderFile & { project: string | null }>> =>
  q(`SELECT f."id", f."name", f."type", f."size", f."by", f."projectId", f."at", p."name" AS "project" FROM "CoworkerFolderFile" f LEFT JOIN "Project" p ON p."id" = f."projectId" AND p."organizationId" = f."organizationId"
     WHERE f."organizationId" = $1 AND f."userId" = $2 AND ($3::boolean OR f."projectId" IS NULL OR f."projectId" = $4) ORDER BY f."projectId" NULLS LAST, lower(f."name")`, who.orgId, who.userId, !at, at?.projectId ?? null)

/** By its name or id. A file of the job's own project goes before one of no project. */
export async function folderBytes(q: Query, who: Person, file: string, at?: { projectId: string | null }): Promise<{ id: string; name: string; bytes: Buffer } | null> {
  const [f] = await q<{ id: string; name: string; bytes: Buffer }>(
    `SELECT "id","name","bytes" FROM "CoworkerFolderFile" WHERE "organizationId" = $1 AND "userId" = $2 AND ("id" = $3 OR ($4::boolean AND lower("name") = lower($3))) AND (NOT $4::boolean OR "projectId" IS NULL OR "projectId" = $5)
     ORDER BY "projectId" NULLS LAST LIMIT 1`, who.orgId, who.userId, file, Boolean(at), at?.projectId ?? null)
  return f ? { ...f, bytes: Buffer.from(f.bytes) } : null
}

export async function dropFromFolder(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const gone = await q<{ type: string; size: number }>(`DELETE FROM "CoworkerFolderFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 RETURNING "type","size"`, who.orgId, who.userId, id)
  if (gone[0]) await appendRecord(q, { orgId: who.orgId, event: 'folder-file-removed', jobId: null, actorId: who.userId, summary: `${gone[0].type}, ${gone[0].size} bytes` }, now)
  return gone.length === 1
}
