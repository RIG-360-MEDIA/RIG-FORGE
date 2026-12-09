/**
 * Same passage, many documents (RC9, 9 Dec 2026).
 *
 * The bylaws library holds 36 copies of the BIS model regulations (SP 73:2023
 * and one "Final Standardized Development and Building Regulations" per state
 * or UT, the same text under another cover). A search across states got the
 * same passage from 25 of them in its top 30, and the clause that answered
 * (NBC 9.5.2: slaughter houses 10 km from an aerodrome) was not in the top 60.
 * The new build reads a near-duplicate document once (services/ingest
 * near_dup.py); this keeps the search right on any index: passages with the
 * same words are one candidate, the best-scored copy.
 *
 * Fingerprint: the passage's words without its first and last three (a copy
 * cut a few characters earlier or later starts and ends with a partial
 * word), plus every figure, as a sorted set. Copies match; different
 * clauses, and rows with other figures, do not.
 */
import { createHash } from 'crypto'

const EDGE = 3

export function passageFingerprint(text: string): string {
  const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:\.\d+)?/gu) ?? []
  const core = words.length > 2 * EDGE + 8 ? words.slice(EDGE, words.length - EDGE) : [...words]
  // Every figure counts, wherever it is: "FAR 1.75 ..." and "FAR 2.25 ..." differ.
  for (const w of words) if (/\d/.test(w)) core.push(w)
  return createHash('sha1').update([...new Set(core)].sort().join(' ')).digest('hex')
}

/** One hit per fingerprint (the first, i.e. the best-scored when sorted), at most `limit`. */
export function dedupePassages<T extends { text: string }>(hits: T[], limit = Infinity): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const h of hits) {
    const f = passageFingerprint(h.text)
    if (seen.has(f)) continue
    seen.add(f)
    out.push(h)
    if (out.length >= limit) break
  }
  return out
}
