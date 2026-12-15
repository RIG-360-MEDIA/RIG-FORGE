/**
 * Answer modes (plan S5.06, K20): the five shapes the answer step can take,
 * instead of one exit (RC-A3).
 *
 *   direct               the figure or rule, cited
 *   case_table           one row per case the documents give, naming the
 *                        parameter that decides between them
 *   premise_correction   the question assumes something the documents contradict
 *   informed_abstention  the documents do not settle it: closest sources listed
 *   clarify              one question about the one parameter that matters
 *
 * The mode is chosen in code from the router class, the sufficiency result
 * and the user's request ("show all cases"); the model is told which shape
 * to write. The case table is rendered in code from rows, never from model
 * text, and every cell passes the sanitiser (gap A7).
 */
import type { QuestionClass } from './route-classes'

export const ANSWER_MODES = ['direct', 'case_table', 'premise_correction', 'informed_abstention', 'clarify'] as const
export type AnswerMode = (typeof ANSWER_MODES)[number]

export interface ModeInput {
  questionClass: QuestionClass
  /** The sufficiency check passed (S5.04). */
  sufficient: boolean
  /** The user asked for every case, or the clarify loop handed over to the table (S5.05). */
  allCases?: boolean
  /** Clarify v2 is on and would ask one question (S5.05). */
  clarifyAvailable?: boolean
}

export function chooseMode(m: ModeInput): AnswerMode {
  if (!m.sufficient) return 'informed_abstention'
  if (m.allCases) return 'case_table'
  if (m.questionClass === 'ambiguous') return m.clarifyAvailable ? 'clarify' : 'case_table'
  return 'direct'
}

/** "show all cases", in English, romanised Hindi and Hindi (C-12; ST5.05.03). */
const ALL_CASES = /(?<![\p{L}])(?:(?:show|give|list|tell)(?: me)? (?:all|every|each) (?:the )?(?:cases?|options?|possibilities|rows?|scenarios?)|all (?:the )?(?:cases|possibilities|scenarios|options)|every case|full table|whole table|sab(?:hi)? (?:cases?|options?|possibilities)|saare (?:cases?|options?)|saari (?:sthitiyan|possibilities)|सभी (?:स्थितियाँ|स्थितियां|केस|मामले|विकल्प)|सारी (?:स्थितियाँ|स्थितियां)|पूरी (?:तालिका|टेबल))(?![\p{L}])/iu

export function wantsAllCases(text: string): boolean {
  return ALL_CASES.test(text.normalize('NFC'))
}

/** The model's refusal token must never reach the user (gap D5). */
export const NO_ANSWER_TOKEN = 'NOT_IN_DOCUMENTS'

/** Streams already drop it (markerStripper in lib/rag/answer.ts); this is for final text. */
export function stripNoAnswerToken(text: string): string {
  return text.split(NO_ANSWER_TOKEN).join('').replace(/[ \t]{2,}/g, ' ').trim()
}

// ─── Case table ─────────────────────────────────────────────────────────────

export interface CaseSource {
  document: string
  page?: number
  /** "notified, current", "draft", "superseded", ... */
  status: string
  /** The [n] of the passage the row comes from. */
  cite: number
}

export interface CaseRow {
  /** The case, e.g. "plot 150-250 sq m". */
  label: string
  /** The figures for the case, each with its own column label. */
  values: Array<{ label: string; value: string }>
  source: CaseSource
}

/**
 * A table cell made safe: no markdown or HTML link or image (gap A7: a
 * document cell must not become a link to anywhere), no pipe or line break
 * that would break the table, no HTML tags.
 */
export function sanitizeCell(s: string): string {
  return s
    .normalize('NFC')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/\b(?:https?|ftp|javascript|data):\S*/gi, '')
    .replace(/[|\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export interface CaseTableOptions {
  /** The parameter that decides between the rows, named above the table. */
  missingParameter?: string
  hindi?: boolean
}

/**
 * A markdown case table: one row per case, one column per figure label (in
 * the order first seen), the source with page and status in the last column.
 * Rows are given by code (from table rows or rule rows), never invented here.
 */
export function renderCaseTable(rows: CaseRow[], opts: CaseTableOptions = {}): string {
  if (!rows.length) return ''
  const cols: string[] = []
  for (const r of rows) for (const v of r.values) if (!cols.includes(sanitizeCell(v.label))) cols.push(sanitizeCell(v.label))
  const hi = opts.hindi === true
  const head = [hi ? 'स्थिति' : 'Case', ...cols, hi ? 'स्रोत' : 'Source']
  const lines = [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => {
      const cells = cols.map((c) => sanitizeCell(r.values.find((v) => sanitizeCell(v.label) === c)?.value ?? '-') || '-')
      const s = r.source
      const src = `${sanitizeCell(s.document)}${s.page ? (hi ? `, पृष्ठ ${s.page}` : `, p. ${s.page}`) : ''}, ${sanitizeCell(s.status)} [${s.cite}]`
      return `| ${sanitizeCell(r.label)} | ${cells.join(' | ')} | ${src} |`
    }),
  ]
  const intro = opts.missingParameter
    ? hi
      ? `उत्तर ${sanitizeCell(opts.missingParameter)} पर निर्भर करता है। दस्तावेज़ों में दी गई हर स्थिति:`
      : `The answer depends on ${sanitizeCell(opts.missingParameter)}. Every case the documents give:`
    : hi ? 'दस्तावेज़ों में दी गई हर स्थिति:' : 'Every case the documents give:'
  return `${intro}\n\n${lines.join('\n')}`
}
