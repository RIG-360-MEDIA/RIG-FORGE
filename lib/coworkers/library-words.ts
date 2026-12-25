/**
 * The words of a file for learning it. Taken out in the worker's own closed box, once, and kept with the file. Scanned
 * pages are read by our own model that sees, a minute at a time, so a thick book never holds the round up.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { boxOf } from './file-kinds'
import { keepText } from './files'
import type { Words } from './library-learn'
import { noHidden } from './letters'
import type { Office } from './office'
import { readScans, unread, type PageReader } from './scans'
import type { ToolContext } from './tools'

const JOB_MS = 60 * 60_000
/** Everything the file says without the marks of our own reader. */
const wordless = (text: string): boolean => !/[\p{L}\p{N}]/u.test(text.replace(/^\[(?:page|slide|sheet) [^\]\n]*\]$|^\((?:no text on this page|most of this page|a drawing made of|the picture of this page|an empty page|a picture without words|read from a scan)[^)\n]*\)$/gm, ''))

/** A small job of its own, so that the reading counts for the person who asked and the door holds its rules. `checkId` keeps it out of the list of jobs. */
async function jobFor(q: Query, orgId: string, fileId: string, now: Date): Promise<ToolContext | null> {
  const [b] = await q<{ id: string; userId: string; coworkerId: string; modelId: string }>(`SELECT "id","userId","coworkerId","modelId" FROM "CoworkerBook" WHERE "organizationId" = $1 AND "fileId" = $2 AND "state" = 'reading' ORDER BY "at", "id" LIMIT 1`, orgId, fileId)
  if (!b) return null
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","label","createdAt","updatedAt","deadlineAt","maxSteps","checkId") VALUES ($1,$2,$3,$4,'Read the scanned pages of a document','planning',$5,2,$6::timestamptz,$6::timestamptz,$7::timestamptz,5,$8)`,
    id, orgId, b.userId, b.coworkerId, b.modelId, now.toISOString(), new Date(now.getTime() + JOB_MS).toISOString(), b.id)
  return { orgId, userId: b.userId, projectId: null, coworkerId: b.coworkerId, jobId: id, actionId: id, idempotencyKey: id, signal: AbortSignal.timeout(JOB_MS) }
}

export const wordsFrom = (db: CoworkerDb, office: Pick<Office, 'open'>, scans?: { reader: PageReader; now?: () => number }): Words => async (orgId, fileId) => {
  const [f] = await db.tx((q) => q<{ type: string; bytes: Buffer; text: string | null }>(`SELECT "type","bytes","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "id" = $2`, orgId, fileId))
  if (!f) return { ok: false, why: 'no-such-file' }
  let text = f.text
  if (text === null) {
    const r = await office.open({ do: 'read', type: boxOf(f.type), bytes: Buffer.from(f.bytes) })
    if (!r.ok) return r
    text = noHidden(String(r.value.text)).replaceAll('\u0000', '')
    const words = text
    await db.tx((q) => keepText(q, orgId, fileId, words, Array.isArray(r.value.notes) ? r.value.notes.map(String) : []))
  }
  if (!scans || unread({ type: f.type, text }).length === 0) return { ok: true, text }
  const now = scans.now ?? Date.now
  const ctx = await db.tx((q) => jobFor(q, orgId, fileId, new Date(now())))
  if (!ctx) return { ok: true, text }
  let end: 'done' | 'failed' = 'failed'
  try {
    const got = await readScans({ db, office, reader: scans.reader, now }, ctx, { id: fileId, type: f.type, bytes: Buffer.from(f.bytes), text })
    end = got.read.length > 0 || got.left.length === 0 ? 'done' : 'failed'
    if (got.left.length === 0) return { ok: true, text: got.text }
    if (got.why === 'time') return { ok: false, why: 'still-reading' }
    // No model that sees: what has words can still be learned; a book that is only pictures cannot.
    return wordless(got.text) ? { ok: false, why: 'scan-not-readable' } : { ok: true, text: got.text }
  } finally {
    await db.tx((q) => q(`UPDATE "CoworkerJob" SET "status" = $3, "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'planning'`, orgId, ctx.jobId, end, new Date(now()).toISOString()))
  }
}
