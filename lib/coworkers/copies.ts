/** Work that only looks like work (B8): a "made" file that is, byte for byte or word for word, one that was given. */
import type { Query } from './db'
import { familyOf } from './file-kinds'
import { hashOf, rootJob, shortName } from './files'
import { plainWords } from './quotes'

/** Letters and figures only: another space or line end is no work either. */
const core = (text: string): string => plainWords(text).replace(/^\[(?:page|slide|sheet) [^\]\n]*\]$/gm, '').replace(/[^\p{L}\p{M}\p{N}=+*/%-]/gu, '')
const LEAST = 20

export interface Copy { of: string; bytes: boolean }
/** The given file that this one repeats, or null. `text` null: only the bytes are looked at. */
export async function copyOfGiven(q: Query, orgId: string, jobId: string, f: { type: string; bytes?: Buffer; text: string | null }): Promise<Copy | null> {
  const root = await rootJob(q, orgId, jobId)
  const given = await q<{ id: string; no: number; type: string; sha256: string; text: string | null }>(`SELECT "id","no","type","sha256","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" <> 'coworker' ORDER BY "no" LIMIT 100`, orgId, root)
  const hash = f.bytes && hashOf(f.bytes)
  const same = given.find((g) => g.sha256 === hash)
  if (same) return { of: shortName(same), bytes: true }
  const words = f.text === null ? '' : core(f.text)
  // From one kind into another, such as Word into PDF, is work that was asked for.
  const said = words.length < LEAST ? undefined : given.find((g) => g.text !== null && familyOf(g.type) === familyOf(f.type) && core(g.text) === words)
  return said ? { of: shortName(said), bytes: false } : null
}
