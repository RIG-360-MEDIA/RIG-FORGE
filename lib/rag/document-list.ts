/**
 * The Bylaws and Central tabs' list of documents (client brief step 5):
 * newest first, each with its date, where the date came from, and a
 * "Superseded" mark for an older version. Dates and status come from the
 * registry fields in the index (lib/rag/versions.ts); without them (before
 * the payload sync), from the file name, folder or title page
 * (lib/rag/years.ts), marked as estimated.
 */
import { getOrgId } from '@/lib/tenant-context'
import { isEstimated, type DateSource } from '@/lib/registry/dates'

import { BYLAWS_COLLECTION, listDocumentHeads, listDocumentPaths } from './qdrant'
import { allStatesOnlyScope, centralScope, stateScope } from './regions'
import { loadVersionIndex, type VersionIndex } from './versions'
import { documentYear } from './years'

export interface BylawsDocumentEntry {
  path: string
  fileName: string
  /** YYYY-MM-DD, when a full date is known. */
  date: string | null
  year: number | null
  dateSource: string | null
  /** The date is a guess from a name (or the registry has nothing yet). */
  estimated: boolean
  status: string | null
  superseded: boolean
  supersededBy: string | null
  amendedBy: string[]
  /** The latest version of its family in the library (registry only). */
  latest: boolean
}

const sortKey = (e: BylawsDocumentEntry) => e.date ?? (e.year ? `${e.year}-00-00` : '')

/** Entries for `paths`, newest first; undated ones last, by name. Superseded ones after current ones of the same date. */
export function documentEntries(paths: string[], index: VersionIndex, years: Map<string, number>): BylawsDocumentEntry[] {
  // "Latest" only means something in a family of two or more versions.
  const familySize = new Map<string, number>()
  for (const v of index.values()) familySize.set(v.familyId, (familySize.get(v.familyId) ?? 0) + 1)
  const out = paths.map((path): BylawsDocumentEntry => {
    const v = index.get(path)
    const fileName = v?.fileName ?? path.split('/').pop() ?? path
    if (v) {
      return {
        path, fileName, date: v.effectiveFrom, year: v.year ?? (v.effectiveFrom ? Number(v.effectiveFrom.slice(0, 4)) : null),
        dateSource: v.dateSource, estimated: isEstimated(v.dateSource as DateSource | null), status: v.status, superseded: v.superseded,
        supersededBy: v.supersededByName, amendedBy: v.amendedByNames, latest: v.latestInFamily && !v.superseded && (familySize.get(v.familyId) ?? 0) > 1,
      }
    }
    const year = years.get(path) ?? null
    return { path, fileName, date: null, year, dateSource: null, estimated: year !== null, status: null, superseded: false, supersededBy: null, amendedBy: [], latest: false }
  })
  return out.sort((a, b) => {
    const ka = sortKey(a), kb = sortKey(b)
    if (!ka !== !kb) return ka ? -1 : 1
    return kb.localeCompare(ka) || Number(a.superseded) - Number(b.superseded) || a.fileName.localeCompare(b.fileName)
  })
}

/** The documents a tab searches: one state's, every state's, or the central ones. */
export async function bylawsDocumentList(opts: { state?: string; area?: 'central' | 'all-states' }): Promise<BylawsDocumentEntry[]> {
  const org = getOrgId()
  const all = await listDocumentPaths(org, BYLAWS_COLLECTION)
  const paths = opts.state ? stateScope(all, opts.state).paths : opts.area === 'central' ? centralScope(all).paths : opts.area === 'all-states' ? allStatesOnlyScope(all).paths : all
  const [index, heads] = await Promise.all([
    loadVersionIndex(org, BYLAWS_COLLECTION),
    listDocumentHeads(org, BYLAWS_COLLECTION).catch(() => new Map<string, string>()),
  ])
  const years = new Map<string, number>()
  for (const p of paths) {
    const y = documentYear(p, heads.get(p))
    if (y) years.set(p, y)
  }
  return documentEntries(paths, index, years)
}
