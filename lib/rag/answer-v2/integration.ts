/**
 * The P5 hooks the answer path calls (lib/rag/answer.ts, lib/rag/understand.ts).
 * Each is reached only when its flag is on; the call sites are one line each.
 */
import type { ModelMessage } from 'ai'

import type { RagPassage, RagRetrieval } from '../answer'
import { analyzeQuery } from '../query-match'
import { printedNumbers, verifyAnswerNumbers } from '../verify-numbers'
import { chooseMode, stripNoAnswerToken, wantsAllCases } from './answer-modes'
import { applyCalcBlocks, type TraceContext } from './calculator'
import { validateCitations } from './citations'
import { answerModesOn, calculatorOn, verifyV2On } from './flags'
import { buildModeAnswerMessages } from './mode-prompt'
import { routeQuestion } from './router-v2'
import { checkSufficiency, informedAbstention, type SufficiencyResult } from './sufficiency'
import { normaliseNumbers } from './units'
import { checkFiguresV2, repairIssues, rowCells, verifyV2Safe } from './verify-v2'

type History = Array<{ role: 'user' | 'assistant'; content: string }>

/** RAG_ANSWER_MODES: the mode prompt (S5.03 class, S5.04 sufficiency, S5.06 shape and authority). */
export function modeAnswerMessages(i: {
  r: RagRetrieval
  question: string
  history: History
  orgName: string
  subject: string
  passagesText: string
  shown: number
  untrustedRule: string
}): ModelMessage[] {
  const route = routeQuestion(i.question, { state: i.r.state ?? null })
  const sufficient = sufficiencyOf(i.r, i.question).sufficient
  const mode = chooseMode({ questionClass: route.class, sufficient, allCases: wantsAllCases(i.question) })
  return buildModeAnswerMessages({
    passages: i.r.passages.slice(0, i.shown),
    state: i.r.state,
    question: i.question,
    history: i.history,
    orgName: i.orgName,
    subject: i.subject,
    passagesText: i.passagesText,
    untrustedRule: i.untrustedRule,
    questionClass: route.class,
    mode,
    calculator: calculatorOn(),
  })
}

/** The rule-arm sufficiency of a retrieval; a failing check counts as sufficient (and is logged). */
export function sufficiencyOf(r: RagRetrieval, question: string): SufficiencyResult {
  try {
    const route = routeQuestion(question, { state: r.state ?? null })
    return checkSufficiency({ passages: r.passages, allMatched: r.allMatched, requirement: r.requirement, missing: r.missing, questionClass: route.class })
  } catch (e) {
    console.warn('[rag] sufficiency check failed, answering unchecked:', e instanceof Error ? e.message : e)
    return { sufficient: true, score: 0.5, reasons: ['check-failed'] }
  }
}

/** S5.04: whether to answer from this bylaws retrieval (RAG_ANSWER_MODES only). */
export function answerFromRetrieval(r: RagRetrieval, question: string): boolean {
  if (!answerModesOn() || r.source !== 'bylaws') return true
  const s = sufficiencyOf(r, question)
  if (!s.sufficient) console.warn('[rag] retrieval not sufficient:', s.reasons.join(', '))
  return s.sufficient
}

/** S5.04: the informed abstention that replaces "not found" with the closest sources. */
export function abstentionText(first: RagRetrieval, question: string, closest: RagRetrieval | null): string {
  const where = first.state ? `the ${first.state} bylaws in the firm's library` : undefined
  return informedAbstention({ question, searched: first.query, passages: (closest ?? first).passages, where })
}

/** Figures each shown passage offers to the calculator: its row cells, else its text. */
export function traceContext(shown: RagPassage[], question: string, ruleValues: number[] = []): TraceContext {
  const cited = new Map<number, number[]>()
  shown.forEach((p, i) => {
    const cells = rowCells(p.values).map((c) => c.value)
    const row = printedNumbers(normaliseNumbers(p.matchedRow ?? ''))
    cited.set(i + 1, cells.length || row.length ? [...cells, ...row] : printedNumbers(normaliseNumbers(p.text)))
  })
  const q = analyzeQuery(question)
  const slots = [...printedNumbers(normaliseNumbers(question)), ...[q.area, q.road, q.height].filter((x): x is number => x !== null)]
  return { slots, cited, rules: ruleValues }
}

/** True when any P5 flag changes the final bylaws answer. */
export function p5FinalOn(): boolean {
  return answerModesOn() || calculatorOn() || verifyV2On()
}

/**
 * The final bylaws answer with the P5 flags that are on, after the impossible-
 * figure guard: citations validated (modes), calc blocks computed
 * (calculator), figures checked by row, flagged not deleted (verify v2; else
 * the v1 check, with calculator outputs allowed).
 */
/** What the figure check did, for the #33 'answer.final' trace event (v2 labels flagged figures, it removes none). */
export interface FinalFigureCheck { removed: unknown[]; verifiedCount: number; flagged: number }

export function finalAnswerV2(text: string, shown: RagPassage[], question: string, onChecked?: (c: FinalFigureCheck) => void): string {
  const hindi = /\p{Script=Devanagari}/u.test(question)
  let out = text
  if (answerModesOn()) out = validateCitations(stripNoAnswerToken(out), shown.length).text
  let calcOutputs: number[] = []
  if (calculatorOn()) {
    const calc = applyCalcBlocks(out, traceContext(shown, question), hindi)
    if (calc.refused.length) console.warn('[rag] calculator refused:', calc.refused.join('; '))
    out = calc.text
    calcOutputs = calc.results.map((r) => r.value)
  }
  if (verifyV2On()) {
    const v2 = verifyV2Safe({ answer: out, passages: shown, question, calcOutputs })
    onChecked?.({ removed: [], verifiedCount: v2.unverified ? 0 : v2.figures.length - v2.flags.length, flagged: v2.flags.length })
    return v2.text
  }
  const v1 = verifyAnswerNumbers({ answer: out, passages: shown, question, ruleValues: calcOutputs })
  onChecked?.({ removed: v1.removed, verifiedCount: v1.verified, flagged: 0 })
  return v1.text
}

/** RAG_VERIFY_V2: the flags of a draft, as reasons for the one repair pass (the cross-check). */
export function verifyV2RepairIssues(draft: string, shown: RagPassage[], question: string): string[] {
  if (!verifyV2On()) return []
  try {
    return repairIssues(checkFiguresV2({ answer: draft, passages: shown, question }).filter((f) => f.flag))
  } catch {
    return []
  }
}
