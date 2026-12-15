/**
 * Question classes for router v2 (plan ST5.03.03, K12).
 *
 * fact                a statement or definition the passages give in words
 * table_rule          one figure read from a table row (FAR, coverage, setback, ...)
 * calculation         a figure worked out from table figures (built-up area, ECS count)
 * multi_part_version  several parts, several states, or a comparison of editions
 * ambiguous           the answer varies by a detail the question does not give
 * out_of_scope        not a question about the bylaws or the firm's documents
 */

export const QUESTION_CLASSES = ['fact', 'table_rule', 'calculation', 'multi_part_version', 'ambiguous', 'out_of_scope'] as const
export type QuestionClass = (typeof QUESTION_CLASSES)[number]

export type RouteSource = 'bylaws' | 'nas' | null

export interface RouteV2 {
  /** Which index answers it; null for the normal chat path. */
  source: RouteSource
  class: QuestionClass
  /** 0..1: how sure the rules are of the class. */
  confidence: number
  /** Why, for the trace (short codes). */
  reasons: string[]
}

export function isQuestionClass(v: unknown): v is QuestionClass {
  return typeof v === 'string' && (QUESTION_CLASSES as readonly string[]).includes(v)
}
