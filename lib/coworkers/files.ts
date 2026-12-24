/**
 * Files in a job. A file never changes once kept, so a yes to "send file X" covers exactly those bytes. Its type comes
 * from what is inside, never from its name. Nothing here opens a file: only the boxed program in office.ts does.
 */
import { createHash, randomUUID } from 'node:crypto'

import type { Thing } from './coverage'
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { shortName } from './words'

export const MAX_FILE = 20 * 1024 * 1024
export const MAX_PER_MESSAGE = 10
const MAX_FILES = 200
const MAX_JOB_BYTES = 200 * 1024 * 1024
const MAX_LOOSE = 30
const LOOSE_HOURS = 24

export type FileType = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt' | 'csv' | 'md' | 'json' | 'xml' | 'png' | 'jpg'
export type FileProblem = 'empty' | 'too-big' | 'unknown-type' | 'old-or-locked' | 'has-macros' | 'too-many-files'
export interface FileView { id: string; /** Its number in the job, from 1. Files in no job yet have none. */ no: number | null; name: string; type: string; size: number; source: 'person' | 'coworker' | 'computer'; messageId: string | null; at: Date; /** A picture of the screen, wiped after use. */ gone: boolean }
interface FileDb { id: string; no: number | null; name: string; type: string; size: number; source: FileView['source']; messageId: string | null; createdAt: Date; gone: boolean }
const COLUMNS = `"id","no","name","type","size","source","messageId","createdAt",(("fleeting" OR "goneAt" IS NOT NULL) AND octet_length("bytes") = 0) AS "gone"`
const view = (f: FileDb): FileView => ({ id: f.id, no: f.no, name: f.name, type: f.type, size: f.size, source: f.source, messageId: f.messageId, at: f.createdAt, gone: f.gone })

/** What a coworker calls a file: `f1`, `f2` … Long random names are often copied wrong. It never changes and is never used again. */
export { shortName }
const numberOf = (name: string): number | null => { const m = /^\s*f(\d{1,6})\s*$/i.exec(name); return m ? Number(m[1]) : null }

const TEXTS = ['txt', 'csv', 'md', 'json', 'xml']
const starts = (b: Buffer, ...head: number[]): boolean => head.every((x, i) => b[i] === x)

/** What the bytes really are. */
export function typeOf(name: string, b: Buffer): { type: FileType } | { why: FileProblem } {
  if (b.length === 0) return { why: 'empty' }
  if (b.length > MAX_FILE) return { why: 'too-big' }
  if (b.subarray(0, 1024).includes('%PDF-')) return { type: 'pdf' }
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { type: 'png' }
  if (starts(b, 0xff, 0xd8, 0xff)) return { type: 'jpg' }
  // Old Office files, and new ones locked with a password.
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) return { why: 'old-or-locked' }
  if (starts(b, 0x50, 0x4b, 3, 4)) {
    if (b.includes('vbaProject.bin')) return { why: 'has-macros' }
    if (b.includes('word/document.xml')) return { type: 'docx' }
    if (b.includes('xl/workbook.xml')) return { type: 'xlsx' }
    if (b.includes('ppt/presentation.xml')) return { type: 'pptx' }
    return { why: 'unknown-type' }
  }
  const wide = starts(b, 0xff, 0xfe) || starts(b, 0xfe, 0xff)
  if (!wide && b.includes(0)) return { why: 'unknown-type' }
  if (!wide && Buffer.from(b.toString('utf8'), 'utf8').length !== b.length) return { why: 'unknown-type' }
  const ext = /\.([a-z]{2,4})$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return { type: (TEXTS.includes(ext) ? ext : 'txt') as FileType }
}

/** A name safe to show and to save under, always ending in the true type. */
export function cleanName(name: string, type: string): string {
  const base = noHidden(name.normalize('NFC')).split(/[/\\]/).at(-1)!.replace(/[\p{Cc}<>:"|?*]/gu, '').replace(/\.(pdf|docx|xlsx|pptx|txt|csv|md|json|xml|png|jpe?g)$/i, '').replace(/^[\s.]+|[\s.]+$/g, '')
  const short = [...base].slice(0, 100).join('').trim()
  return `${short === '' || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `file ${short}`.trim() : short}.${type}`
}

/** The job the person started, above any helper. */
export async function rootJob(q: Query, orgId: string, jobId: string): Promise<string | null> {
  const [r] = await q<{ id: string }>(
    `WITH RECURSIVE up AS (SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
       UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
     SELECT "id" FROM up WHERE "parentJobId" IS NULL`, orgId, jobId)
  return r?.id ?? null
}

interface NewFile { name: string; bytes: Buffer; source: FileView['source']; jobId: string | null; actionId: string | null; fleeting?: boolean }

async function insert(q: Query, who: Person, f: NewFile, type: FileType, now: Date): Promise<FileView> {
  const id = randomUUID()
  const made = await q<FileDb>(
    `INSERT INTO "CoworkerFile" ("id","organizationId","userId","jobId","source","actionId","name","type","size","sha256","bytes","createdAt","fleeting","no")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::int,$10,$11,$12::timestamptz,$13::boolean, CASE WHEN $4::text IS NULL THEN NULL ELSE (SELECT COALESCE(max("no"), 0) + 1 FROM "CoworkerFile" WHERE "organizationId" = $2 AND "jobId" = $4) END) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
    id, who.orgId, who.userId, f.jobId, f.source, f.actionId, cleanName(f.name, type), type, f.bytes.length, createHash('sha256').update(f.bytes).digest('hex'), f.bytes, now.toISOString(), f.fleeting ?? false,
  )
  if (made[0]) return view(made[0])
  const [had] = await q<FileDb>(`SELECT ${COLUMNS} FROM "CoworkerFile" WHERE "organizationId" = $1 AND "actionId" = $2`, who.orgId, f.actionId)
  if (!had) throw new Error('file-not-kept')
  return view(had)
}

/** From the page, before the message is sent. */
export async function upload(db: CoworkerDb, who: Person, name: string, bytes: Buffer, now = new Date(), fleeting = false): Promise<{ ok: true; file: FileView } | { ok: false; why: FileProblem }> {
  const t = typeOf(name, bytes)
  if ('why' in t) return { ok: false, why: t.why }
  return db.tx(async (q) => {
    await q(`SELECT pg_advisory_xact_lock(7206, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
    await q(`DELETE FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NULL AND "createdAt" < $3::timestamptz`, who.orgId, who.userId, new Date(now.getTime() - LOOSE_HOURS * 3_600_000).toISOString())
    const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NULL`, who.orgId, who.userId)
    if (Number(n!.n) >= MAX_LOOSE) return { ok: false, why: 'too-many-files' }
    return { ok: true, file: await insert(q, who, { name, bytes, source: 'person', jobId: null, actionId: null, fleeting }, t.type, now) }
  })
}

/** A text Forge wrote down for the person, such as a recording. It waits like an uploaded file. */
export const keepLoose = (q: Query, who: Person, name: string, bytes: Buffer, now: Date): Promise<FileView> => insert(q, who, { name, bytes, source: 'person', jobId: null, actionId: null }, 'txt', now)

const full = async (q: Query, orgId: string, jobId: string, more: number, bytes: number): Promise<boolean> => {
  const [have] = await q<{ n: bigint; size: bigint }>(`SELECT count(*) AS n, COALESCE(sum("size"), 0) AS size FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)
  return Number(have!.n) + more > MAX_FILES || Number(have!.size) + bytes > MAX_JOB_BYTES
}

/** Joins the person's own waiting files to the job. All of them or none. `messageId` null = the first message. */
export async function attach(q: Query, who: Person, jobId: string, messageId: string | null, ids: readonly string[]): Promise<boolean> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return true
  if (wanted.length > MAX_PER_MESSAGE) return false
  const rows = await q<{ size: number }>(`SELECT "size" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NULL AND "id" = ANY($3::text[]) FOR UPDATE`, who.orgId, who.userId, wanted)
  if (rows.length !== wanted.length || (await full(q, who.orgId, jobId, rows.length, rows.reduce((n, r) => n + r.size, 0)))) return false
  await q(`UPDATE "CoworkerFile" f SET "jobId" = $4, "messageId" = $5, "no" = n."no" FROM (
      SELECT "id", (SELECT COALESCE(max("no"), 0) FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $4) + row_number() OVER (ORDER BY array_position($3::text[], "id")) AS "no" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = ANY($3::text[])) n
    WHERE f."organizationId" = $1 AND f."userId" = $2 AND f."id" = n."id"`, who.orgId, who.userId, wanted, jobId, messageId)
  return true
}

/** What the model is told about a message's files. The same every time the job is read again. */
export async function filesNote(q: Query, orgId: string, jobId: string, messageId: string | null): Promise<string> {
  const rows = await q<FileDb>(`SELECT ${COLUMNS} FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" = 'person' AND "messageId" IS NOT DISTINCT FROM $3 ORDER BY "no"`, orgId, jobId, messageId)
  return rows.length === 0 ? '' : `\n\nAttached files (id, name, bytes):\n${rows.map((f) => `${shortName(f)} ${JSON.stringify(f.name)} ${f.size}`).join('\n')}`
}

/** The same files, for the count of what was really opened. */
export async function givenFiles(q: Query, orgId: string, jobId: string, messageId: string | null): Promise<Thing[]> {
  const rows = await q<FileDb>(`SELECT ${COLUMNS} FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" = 'person' AND "messageId" IS NOT DISTINCT FROM $3 ORDER BY "no"`, orgId, jobId, messageId)
  return rows.map((f) => ({ id: shortName(f), name: f.name }))
}

export interface JobPlace { orgId: string; userId: string; jobId: string; actionId: string }

/** A file a coworker made or fetched. `fleeting`: a picture of a window, gone when the job ends. */
export async function keep(db: CoworkerDb, at: JobPlace, source: 'coworker' | 'computer', name: string, bytes: Buffer, now = new Date(), fleeting = false): Promise<{ ok: true; file: FileView } | { ok: false; why: FileProblem | 'no-such-job' }> {
  const t = typeOf(name, bytes)
  if ('why' in t) return { ok: false, why: t.why }
  return db.tx(async (q) => {
    const root = await rootJob(q, at.orgId, at.jobId)
    if (!root) return { ok: false, why: 'no-such-job' }
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, at.orgId, root)
    if (await full(q, at.orgId, root, 1, bytes.length)) return { ok: false, why: 'too-many-files' }
    return { ok: true, file: await insert(q, at, { name, bytes, source, jobId: root, actionId: at.actionId, fleeting }, t.type, now) }
  })
}

export async function jobFiles(q: Query, orgId: string, jobId: string): Promise<FileView[]> {
  const root = await rootJob(q, orgId, jobId)
  return root ? (await q<FileDb>(`SELECT ${COLUMNS} FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, orgId, root)).map(view) : []
}

export interface OpenFile { id: string; no: number | null; name: string; type: string; sha256: string; bytes: Buffer; text: string | null; notes: string[] }

/** Only a file of this same job, or of a helper in it. */
export async function openFile(q: Query, orgId: string, jobId: string, id: string): Promise<OpenFile | null> {
  const root = await rootJob(q, orgId, jobId)
  if (!root) return null
  const [f] = await q<OpenFile>(`SELECT "id","no","name","type","sha256","bytes","text","notes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "goneAt" IS NULL AND ("id" = $3 OR "no" = $4::int)`, orgId, root, id, numberOf(id))
  return f ? { ...f, bytes: Buffer.from(f.bytes) } : null
}

export async function keepText(q: Query, orgId: string, id: string, text: string, notes: readonly string[]): Promise<void> {
  await q(`UPDATE "CoworkerFile" SET "text" = $3, "notes" = $4::text[] WHERE "organizationId" = $1 AND "id" = $2`, orgId, id, text.replaceAll('\u0000', ''), notes)
}

const MOST_PAPER = 400_000
/** The words of the papers this job was given, as far as they were read: how names are spelled there counts. */
export async function paperWords(q: Query, orgId: string, jobId: string): Promise<string> {
  const root = await rootJob(q, orgId, jobId)
  const rows = await q<{ text: string }>(`SELECT left("text", $3::int) AS "text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" <> 'coworker' AND "text" IS NOT NULL ORDER BY "no" LIMIT 40`, orgId, root, MOST_PAPER)
  return rows.map((r) => r.text).join('\n').slice(0, MOST_PAPER)
}

/** Wipes the screen pictures of a job that ended. The row stays, so the job still reads the same. */
export async function wipePictures(q: Query, orgId: string, jobId: string): Promise<void> {
  await q(`UPDATE "CoworkerFile" SET "bytes" = '', "text" = NULL WHERE "organizationId" = $1 AND "jobId" = $2 AND "fleeting" AND octet_length("bytes") > 0`, orgId, jobId)
}
/** After an hour, whatever the job is doing. The worker calls this every hour. */
export async function wipeOldPictures(db: CoworkerDb, now = new Date()): Promise<void> {
  await db.tx((q) => q(`UPDATE "CoworkerFile" SET "bytes" = '', "text" = NULL WHERE "fleeting" AND octet_length("bytes") > 0 AND "createdAt" < $1::timestamptz`, new Date(now.getTime() - 3_600_000).toISOString()))
}

/** For the person's own download. */
export async function download(q: Query, who: Person, id: string): Promise<{ name: string; bytes: Buffer } | null> {
  const [f] = await q<{ name: string; bytes: Buffer }>(`SELECT "name","bytes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND octet_length("bytes") > 0`, who.orgId, who.userId, id)
  return f ? { name: f.name, bytes: Buffer.from(f.bytes) } : null
}
