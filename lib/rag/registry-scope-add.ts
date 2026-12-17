import type { VersionIndex } from './versions'

/**
 * RAG_REGISTRY_SCOPE_ADD (default off; on = 1): which documents a state or
 * the Central tab searches is decided by folder and file names
 * (regions.ts). The registry, which records each document's state and kind,
 * could only narrow that list. A national code kept in a folder such as
 * "Solid Waste Management" or "ELECTRICAL CODES" was never searched under
 * Central, and an Uttarakhand rule kept in the top-level folder never under
 * Uttarakhand.
 *
 * On: documents the registry places in the chosen state are added to a state
 * search (BIS model copies excluded: stateScope handles those), and
 * documents with no state and a national kind are added to the Central
 * search. Diagnosis 2026-12-18: on top of RAG_MATCHER_MIX_PLAIN=4, 550 -> 579
 * of 913 (40 gained, 11 lost); Central 49 -> 67 of 116.
 */
export function registryScopeAddOn(raw: string | undefined = process.env.RAG_REGISTRY_SCOPE_ADD): boolean {
  const v = raw?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** Kinds of a document with no state that count as national for the Central tab. */
export const CENTRAL_KINDS: ReadonlySet<string> = new Set(['gazette', 'national_code', 'model_regulation', 'guidance'])

/** Documents to add to the scope: in `allPaths`, not in `have`, placed by the registry. */
export function registryAdditions(
  index: VersionIndex,
  allPaths: readonly string[],
  have: ReadonlySet<string>,
  target: { state?: string; central?: boolean },
): string[] {
  if (!index.size || (!target.state && !target.central)) return []
  return allPaths.filter((p) => {
    if (have.has(p)) return false
    const v = index.get(p)
    if (!v) return false
    if (target.state) return v.jurisdictionState === target.state && v.docType !== 'model_regulation'
    return !v.jurisdictionState && !!v.docType && CENTRAL_KINDS.has(v.docType)
  })
}
