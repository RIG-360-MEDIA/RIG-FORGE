/**
 * Scorer v2 (plan ST0.03.02). Stub: the defect tests in
 * tests/unit/eval-scorer-defects.test.ts are committed first and fail.
 */
export type VerdictClass = 'CORRECT' | 'PARTIAL' | 'WRONG' | 'ABSTAIN-FALSE' | 'ABSTAIN-INFORMED' | 'ABSTAIN-UNINFORMED'
  | 'PREMISE-CORRECTED' | 'CASES-RIGHT' | 'CLARIFY-RIGHT' | 'CLARIFY-UNNEEDED' | 'ERROR'
export type Behaviour = 'answer' | 'abstain' | 'clarify' | 'trap' | 'false_premise'
export interface GoldItemV2 {
  id: string
  type: string
  category?: string
  expected_behaviour?: string
  trap_resolution?: 'answer' | 'abstain'
  expected?: Record<string, unknown> | null
}
export interface JudgeInput { verdict: VerdictClass | 'correct' | 'wrong' | 'abstained'; stated_value?: string | null }
export type NumericV2Verdict = 'correct' | 'partial' | 'wrong_value' | 'unit_unknown' | 'no_headline' | 'needs_judge' | 'no_gold_figure'
export interface ScoreV2 { outcome: 'correct' | 'partial' | 'wrong' | 'abstained' | 'error' | 'unscored'; verdictClass: VerdictClass | null; success: boolean; crag: number | null; flags: string[] }

const notYet = (): never => { throw new Error('scorer v2 not implemented yet') }
export function behaviourOf(_item: GoldItemV2): Behaviour { return notYet() }
export function successClass(_item: GoldItemV2): VerdictClass { return notYet() }
export function scoreNumericV2(_stated: string | null | undefined, _item: GoldItemV2): { verdict: NumericV2Verdict } { return notYet() }
export function outcomeV2(_item: GoldItemV2, _row: { answer?: string; error?: unknown }, _judge?: JudgeInput): ScoreV2 { return notYet() }
