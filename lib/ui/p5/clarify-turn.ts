/**
 * Clarify turn model (plan S5.11, ST5.11.01). The server writes the clarify
 * question as text (askText in lib/assistant/clarify-v2/policy.ts):
 *   "<question> Options in the documents: A / B / C. Or say "show all cases" ..."
 * The UI shows one question, option chips, a free-text input and a
 * "show all cases" button. Parsing is defensive: if the text is not of that
 * shape the message renders as ordinary markdown.
 */
export const SHOW_ALL_CASES_EN = 'show all cases'
export const SHOW_ALL_CASES_HI = 'सभी स्थितियाँ'

export interface ClarifyTurnModel {
  question: string
  options: string[]
  hindi: boolean
}

const OPT_EN = /\s*Options in the documents:\s*(.+?)\.(?=\s|$)/
const OPT_HI = /\s*विकल्प:\s*(.+?)।/
const ALL_EN = /\s*Or say "show all cases"[^.]*\.?/
const ALL_HI = /\s*या "सभी स्थितियाँ"[^।]*।?/

export function parseClarifyTurn(text: string): ClarifyTurnModel | null {
  const t = text.normalize('NFC').trim()
  const hindi = /\p{Script=Devanagari}/u.test(t)
  if (!(hindi ? ALL_HI : ALL_EN).test(t)) return null
  const opt = t.match(hindi ? OPT_HI : OPT_EN)
  const options = opt ? opt[1]!.split('/').map((s) => s.trim()).filter(Boolean) : []
  const question = t.replace(hindi ? OPT_HI : OPT_EN, '').replace(hindi ? ALL_HI : ALL_EN, '').trim()
  // One question only: more than one question mark means this is not a clarify turn.
  if (!question || (question.match(/[?？]/g) ?? []).length > 1) return null
  return { question, options, hindi }
}

/** The text sent for the "show all cases" button (the phrase clarify v2 understands). */
export const showAllText = (hindi: boolean) => (hindi ? SHOW_ALL_CASES_HI : SHOW_ALL_CASES_EN)

/** The text sent for an option chip or the free-text box: the plain answer. */
export const answerText = (s: string) => s.trim().slice(0, 500)
