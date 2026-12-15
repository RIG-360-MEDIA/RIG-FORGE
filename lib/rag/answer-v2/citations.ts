/**
 * Citations validated (plan ST5.06.04, gap D4, M-GEN-06).
 *
 * Every [n] must point at a passage the model was shown; any other mark is
 * removed (never renumbered: a wrong number moved to a right-looking one is
 * worse). "Sources" are shown only when the answer cites at least one.
 */

const MARK = /[[【](\d{1,3})[\]】]/g

export interface CitationCheck {
  text: string
  /** Valid passage numbers cited, in first-use order. */
  cited: number[]
  /** Numbers that pointed at no shown passage and were removed. */
  invalid: number[]
}

export function validateCitations(answer: string, shownCount: number): CitationCheck {
  const cited: number[] = []
  const invalid: number[] = []
  const text = answer.replace(MARK, (_m, d: string) => {
    const n = Number(d)
    if (n >= 1 && n <= shownCount) {
      if (!cited.includes(n)) cited.push(n)
      return `[${n}]`
    }
    if (!invalid.includes(n)) invalid.push(n)
    return ''
  })
  return { text, cited, invalid }
}

/** A "Sources" block may be shown only for an answer that cites a shown passage. */
export function showSources(answer: string, shownCount: number): boolean {
  return validateCitations(answer, shownCount).cited.length > 0
}
