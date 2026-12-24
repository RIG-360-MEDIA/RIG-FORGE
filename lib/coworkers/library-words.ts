/** The words of a file for learning it. Taken out in the worker's own closed box, once, and kept with the file. */
import type { CoworkerDb } from './db'
import { keepText } from './files'
import type { Words } from './library-learn'
import type { Office } from './office'

export const wordsFrom = (db: CoworkerDb, office: Pick<Office, 'open'>): Words => async (orgId, fileId) => {
  const [f] = await db.tx((q) => q<{ type: string; bytes: Buffer; text: string | null }>(`SELECT "type","bytes","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "id" = $2`, orgId, fileId))
  if (!f) return { ok: false, why: 'no-such-file' }
  if (f.text !== null) return { ok: true, text: f.text }
  const r = await office.open({ do: 'read', type: ['csv', 'md', 'json', 'xml'].includes(f.type) ? 'txt' : (f.type as 'pdf'), bytes: Buffer.from(f.bytes) })
  if (!r.ok) return r
  const text = String(r.value.text).replaceAll('\u0000', '')
  await db.tx((q) => keepText(q, orgId, fileId, text, Array.isArray(r.value.notes) ? r.value.notes.map(String) : []))
  return { ok: true, text }
}
