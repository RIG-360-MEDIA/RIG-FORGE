/**
 * One precedence for the flag-gated hooks that P1 retrieval v2 (#47,
 * lib/rag/v2) and P5 answer v2 (#45, lib/rag/answer-v2) put into the same
 * functions of answer.ts and understand.ts (red team RT-B-10). No feature is
 * switched off silently: stages that compose all run; where only one can win,
 * the loser is listed in `conflicts`, logged once, and shown by config-status.
 *
 *   Final answer (finalBylawsAnswer), in this order, every stage that is on
 *   (`final` lists the stages that run):
 *     1. absence rewrite on the draft (RAG_RETRIEVAL_V2 + RAG_ABSENCE_REWRITE)
 *     2. figure check: P5 finalAnswerV2 (RAG_ANSWER_MODES / RAG_CALCULATOR /
 *        RAG_VERIFY_V2) instead of the v1 verifyAnswerNumbers
 *     3. source lines (always)
 *   The #33 trace event 'answer.final' sits on the v1 figure check; when #33
 *   and #45 are both merged, add the same event to the P5 branch
 *   (docs/quality/MERGE-ORDER.md).
 *   System prompt (buildAnswerMessages), one of:
 *     RAG_ANSWER_MODES mode prompt > E7 short head (RAG_CONTEXT_V2 +
 *     RAG_PROMPT_VARIANT=short) > classic. Passages follow context v2 in all.
 *   Bylaws planning (planDocumentQuery), one of:
 *     retrieval v2 planner (RAG_RETRIEVAL_V2; soft place, asks only missing
 *     slots) > clarify v2 (RAG_CLARIFY_V2) > v1.
 */
import { answerModesOn, calculatorOn, clarifyV2On, verifyV2On } from './answer-v2/flags'
import { absenceRewriteEnabled, contextV2Enabled, retrievalV2Enabled, v2Settings } from './v2/settings'

type Env = Record<string, string | undefined>

/** The final-answer stages that run (a set; the order is fixed above). */
export type FinalStage = 'verify-v1' | 'p5-final' | 'absence-rewrite'

export interface AnswerHooks {
  prompt: 'modes' | 'short' | 'classic'
  final: FinalStage[]
  plan: 'retrieval-v2' | 'clarify-v2' | 'v1'
  /** Features that are on but overridden by a higher one (never silent). */
  conflicts: string[]
}

export function answerHooks(env: Env = process.env): AnswerHooks {
  const modes = answerModesOn(env)
  const p5Final = modes || calculatorOn(env) || verifyV2On(env)
  const short = contextV2Enabled(env) && v2Settings(env).context.promptVariant === 'short'
  const retrievalV2 = retrievalV2Enabled(env)
  const clarifyV2 = clarifyV2On(env)
  const conflicts: string[] = []
  if (modes && short) conflicts.push('RAG_PROMPT_VARIANT=short is not used: RAG_ANSWER_MODES owns the system prompt')
  if (retrievalV2 && clarifyV2) conflicts.push('RAG_CLARIFY_V2 is not used for bylaws planning: the RAG_RETRIEVAL_V2 planner asks the missing slots')
  return {
    prompt: modes ? 'modes' : short ? 'short' : 'classic',
    final: [p5Final ? 'p5-final' : 'verify-v1', ...(absenceRewriteEnabled(env) ? ['absence-rewrite' as const] : [])],
    plan: retrievalV2 ? 'retrieval-v2' : clarifyV2 ? 'clarify-v2' : 'v1',
    conflicts,
  }
}

let logged = ''

/** answerHooks() for this request, with any conflict logged once per distinct set. */
export function currentAnswerHooks(env: Env = process.env): AnswerHooks {
  const h = answerHooks(env)
  const key = h.conflicts.join('|')
  if (key && key !== logged) {
    logged = key
    console.warn('[rag] feature precedence:', h.conflicts.join('; '))
  }
  return h
}
