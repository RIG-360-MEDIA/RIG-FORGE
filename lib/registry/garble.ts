/**
 * Garbled-text detector (plan P2 ST2.06.02): the TS port of
 * services/ingest/forge_ingest/garble.py. The projection uses it to leave a
 * garbled segment out of the context prefix; the ingest side asserts that no
 * prefix it embeds is garbled. Both sides run
 * services/ingest/tests/fixtures/garble-cases.json, so they cannot drift.
 */

/** Fragments of the broken conversion of the BIS SP 73 Hindi title. "भिन" only when no Devanagari letter or sign follows (so विभिन्न and भिन्न are not garbled). */
const GARB = /एिं|वनमााण|भिन(?![\u0900-\u097f\u200c\u200d])|वनयमािली|मानकीकृत\s+वन/
/** The same 3+ letter Devanagari run twice in a row; garbled when found twice or more. */
const DOUBLE = /([\u0900-\u097f]{3,})\1/g

export function garbled(text: string | null | undefined): boolean {
  const t = text ?? ''
  return GARB.test(t) || [...t.matchAll(DOUBLE)].length >= 2
}
