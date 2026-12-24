/** Takes the words out of files a person wants to look into. Only the worker runs this: the locked box opens the file. */
import type { CoworkerDb } from './db'
import { keepText, type FileType } from './files'
import type { Office } from './office'

/** Another worker may take it over when this one stopped halfway. */
const LEASE_MS = 3 * 60_000

/** One file, the one asked for first. Returns false when nobody wants one. */
export async function readWanted(db: CoworkerDb, office: Pick<Office, 'open'>, now = Date.now): Promise<boolean> {
  const at = now()
  const [f] = await db.tx((q) => q<{ id: string; organizationId: string; type: string; bytes: Buffer }>(
    `UPDATE "CoworkerFile" SET "wantText" = $2::timestamptz WHERE "id" = (SELECT "id" FROM "CoworkerFile" WHERE "wantText" <= $1::timestamptz AND "text" IS NULL AND "whyNoText" IS NULL ORDER BY "wantText", "id" LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING "id","organizationId","type","bytes"`, new Date(at).toISOString(), new Date(at + LEASE_MS).toISOString()))
  if (!f) return false
  const bytes = Buffer.from(f.bytes)
  const a = bytes.length === 0 ? { ok: false as const, why: 'gone' } : await office.open({ do: 'read', type: (['csv', 'md', 'json', 'xml'].includes(f.type) ? 'txt' : f.type) as FileType, bytes })
  await db.tx(async (q) => {
    if (a.ok) await keepText(q, f.organizationId, f.id, String(a.value.text ?? ''), Array.isArray(a.value.notes) ? a.value.notes.map(String) : [])
    await q(`UPDATE "CoworkerFile" SET "wantText" = NULL, "whyNoText" = $3 WHERE "organizationId" = $1 AND "id" = $2`, f.organizationId, f.id, a.ok ? null : a.why.slice(0, 100))
  })
  return true
}
