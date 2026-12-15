/**
 * Absence claims (RC4, 9 Dec 2026; carried from PR-C, branch
 * claude/rag-correctness-2f58fd commits ddc7a23, 5fe23e7). Applied to bylaws
 * answers only with RAG_RETRIEVAL_V2 and RAG_ABSENCE_REWRITE both on: it
 * changes answer text, so it is its own switch (plan RT1-04).
 *
 * An answer is written from a handful of passages, an excerpt of each
 * document. It can say what those passages give; it cannot know what a
 * document lacks. "The 2008 edition has no such row" (production acceptance,
 * up07) was false: the row was in a page the search had not returned, and
 * the figure checks never saw it, because it states no figure.
 *
 * A sentence that claims a document, edition, table or code lacks something
 * is found here and replaced by what is actually known: the passages
 * searched do not show it. Statements about the passages themselves ("the
 * passages do not give ...") are honest and kept, and so are rules that are
 * negative in content ("a basement is not counted in FAR").
 */

const DOC = String.raw`(?:(?:the\s+)?(?:\d{4}\s+)?(?:edition|version|document|bye-?\s?laws?|bylaws?|byelaws|regulations?|code|nbc|table|annex(?:ure)?|schedule|notification|amendment|g\.?\s?o\.?|order|rules?)(?:\s+(?:of|from|dated)\s+\d{4})?)`
// Verbs only a document does lack with ("does not specify ..."), and verbs a
// rule also uses ("the code does not include projections up to 0.75 m" is a
// rule): those count only with a lacking object ("such a row", "any figure").
// Independent review 9 Dec.
const LACK_OBJECT = String.raw`(?:(?:any|such|a|an|the|this|that)\s+){0,2}(?:separate\s+|specific\s+|such\s+)?(?:row|clause|provision|entry|rule|requirement|figure|limit|value|table|mention|norm|standard)s?\b`
const LACK_VERB = String.raw`(?:does|do|did)\s*n[o']t\s+(?:(?:specify|provide|give|list|mention|prescribe|state|define)\b|(?:contain|include|have|cover|carry|set)\s+${LACK_OBJECT})`
const NOT_GIVEN = String.raw`(?:is|are|was|were)\s+not\s+(?:specified|given|mentioned|listed|provided|prescribed|stated|covered|defined|included)\s+(?:in|by|anywhere\s+in)\s+${DOC}`

// "It" / "they" are often the regulated thing, not a document: "It does not
// include the stilt floor in FAR" is a rule (red team 9 Dec). With them, only
// verbs a document does count.
const IT_LACK = String.raw`\b(?:it|they)\s+(?:does|do|did)\s*n[o']t\s+(?:specify|mention|list|prescribe|state|define|give)\b`

const ABSENCE = [
  new RegExp(String.raw`\b${DOC}\s+${LACK_VERB}\b`, 'i'),
  new RegExp(IT_LACK, 'i'),
  new RegExp(String.raw`\b${DOC}\s+(?:has|have|had|contains?|gives?|lists?)\s+no\s+(?:such\s+)?(?:row|clause|provision|entry|rule|requirement|figure|limit|value|table|mention|separate)`, 'i'),
  new RegExp(String.raw`\bno\s+such\s+(?:row|clause|provision|entry|rule|requirement|table)\b`, 'i'),
  new RegExp(String.raw`\b${NOT_GIVEN}`, 'i'),
  new RegExp(String.raw`\bthere\s+is\s+no\s+(?:such\s+)?(?:row|clause|provision|entry|rule|requirement|table)\s+(?:in|for)\b`, 'i'),
  // Hindi: "… में ऐसी कोई पंक्ति/प्रावधान नहीं है"
  /(?:में|मे)\s+(?:ऐसी|ऐसा|कोई)\s+(?:कोई\s+)?(?:पंक्ति|प्रावधान|नियम|उल्लेख)\s+नहीं/u,
]
/** The passages themselves as the subject: an honest statement, kept. */
const ABOUT_PASSAGES = /\b(?:passages?|excerpts?|extracts?|pages?\s+(?:shown|searched|provided))\b|अंश/i

export const ABSENCE_REPLACEMENT = 'The passages searched do not show this; the document itself may still have it, so open it to check.'
/** In a table cell: short, so the table keeps its shape. */
export const ABSENCE_CELL = 'Not in the passages searched'
export const ABSENCE_CELL_HI = 'खोजे गए अंशों में नहीं'
export const ABSENCE_REPLACEMENT_HI = 'खोजे गए अंशों में यह नहीं दिखा; दस्तावेज़ में यह फिर भी हो सकता है, इसलिए उसे खोलकर देखें।'

/** Sentences, clauses after ";" (only the absence clause of a mixed sentence goes), or list items. */
function pieces(text: string): string[] {
  return text.split(/(?<=[.!?।;])\s+|(?=\n)/u)
}

export function isAbsenceClaim(sentence: string): boolean {
  return !ABOUT_PASSAGES.test(sentence) && ABSENCE.some((re) => re.test(sentence))
}

/** The absence claims in `text`, for the answer check to name. */
export function absenceClaims(text: string): string[] {
  return pieces(text).map((s) => s.trim()).filter((s) => s && isAbsenceClaim(s))
}

/** `text` with every absence claim replaced by what the search can know. */
export function withoutAbsenceClaims(text: string): { text: string; replaced: number } {
  let replaced = 0
  const out = text.split(/(\n)/).map((line) => {
    if (line === '\n') return line
    // A table row: each cell on its own, the pipes kept (red team 9 Dec).
    if (/^\s*\|.*\|\s*$/.test(line)) {
      return line.split('|').map((cell) => {
        if (!cell.trim() || !isAbsenceClaim(cell)) return cell
        replaced++
        return ` ${/\p{Script=Devanagari}/u.test(cell) ? ABSENCE_CELL_HI : ABSENCE_CELL} `
      }).join('|')
    }
    const lead = /^\s*(?:[-*]\s+|\d+[.)]\s+)?/.exec(line)![0]
    const parts = pieces(line.slice(lead.length))
    const kept = parts.map((s) => {
      if (!isAbsenceClaim(s)) return s
      replaced++
      return /\p{Script=Devanagari}/u.test(s) ? ABSENCE_REPLACEMENT_HI : ABSENCE_REPLACEMENT
    })
    // One replacement per line is enough: the same statement twice reads as noise.
    const dedup = kept.filter((s, i) => !(i > 0 && s === kept[i - 1] && (s === ABSENCE_REPLACEMENT || s === ABSENCE_REPLACEMENT_HI)))
    return lead + dedup.join(' ')
  })
  return { text: out.join(''), replaced }
}
