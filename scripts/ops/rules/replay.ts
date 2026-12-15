/**
 * Nightly rules replay (plan ST0.11.04, ST7.02.08; M-OPS-11, TH-31, AL-28;
 * N1, RT3-01, RT4-02, JUDGE-3 fixes 1 and 2).
 *
 * Replays the BY-VAL rule-type items and the RULE-PROBE items through
 * findRule against the CURRENT approved rules and compares only deterministic
 * outputs (kind, rule id, value, unit) and the locked scorer's verdict on that
 * value with the last judged run. Never LLM text, so model noise cannot fire
 * AL-28. Pure: rows, items, the last run and approval rows are passed in.
 *
 * Data-content flag (06 class (c), rules part) is false when any of:
 *  - an outcome changed with no reviewed approval row for that rule dated
 *    between the two runs (unexplained -> AL-28)
 *  - an item went from correct to not correct (explained or not)
 *  - an item exercising a changed rule is not correct
 *  - a changed rule is exercised by fewer than 3 items ("not measured")
 */
import { scoreNumeric, type GoldUnit, type NumericVerdict } from '@/lib/eval/scorers'
import { findRule, type Band, type RuleQuery, type RuleRow } from '@/lib/rules/find-rule'

import { sha256 } from '../lib/cli'

export const MIN_EXERCISING_ITEMS = 3

export type StateRuleRow = RuleRow & { state: string }

export interface RuleItem {
  id: string
  /** 'BY-VAL' rule lookup / numeric_compute items, or 'RULE-PROBE'. */
  source: string
  state: string
  query: RuleQuery
  gold: { value: string; unit: GoldUnit }
}

export interface Outcome {
  kind: 'rule' | 'needs_input' | 'conflict' | 'no_rule'
  ruleId: string | null
  value: number | null
  valueText: string | null
  unit: string | null
  verdict: NumericVerdict
}

export interface ApprovalRow {
  ruleId: string
  reviewer: string | null
  at: string
}

export interface ItemChange {
  itemId: string
  before: Outcome
  after: Outcome
  ruleIds: string[]
  explainedBy: ApprovalRow | null
}

export interface RulesReplayReport {
  rules: number
  items: number
  rulesDataHash: string
  outcomes: Record<string, Outcome>
  changes: ItemChange[]
  unexplained: ItemChange[]
  correctToNotCorrect: string[]
  perRule: Array<{ ruleId: string; exercising: number; notCorrect: number; measured: boolean }>
  coverage: number | null
  dataContent: boolean
  reasons: string[]
}

const UNIT_TEXT: Record<string, string> = { ratio: '', percent: '%', '%': '%', m: ' m', metre: ' m', sqm: ' sq m', m2: ' sq m', ft: ' ft', storeys: ' storeys', floors: ' storeys', count: '' }

/** The value as the answer step would state it, scored by the locked scorer. */
export function renderValue(row: RuleRow): string {
  if (row.value === null) return row.valueText ?? ''
  return `${row.value}${UNIT_TEXT[row.unitSi.toLowerCase()] ?? ` ${row.unitSi}`}`
}

export function outcomeFor(rows: StateRuleRow[], item: RuleItem): Outcome {
  const a = findRule(rows.filter((r) => r.state.toLowerCase() === item.state.toLowerCase()), item.query)
  if (a.kind !== 'rule') return { kind: a.kind, ruleId: null, value: null, valueText: null, unit: null, verdict: 'missing' }
  return { kind: 'rule', ruleId: a.row.id, value: a.row.value, valueText: a.row.valueText, unit: a.row.unitSi, verdict: scoreNumeric(renderValue(a.row), item.gold).verdict }
}

const key = (o: Outcome) => JSON.stringify([o.kind, o.ruleId, o.value, o.valueText, o.unit, o.verdict])

export function rulesDataHash(rows: StateRuleRow[]): string {
  const canon = [...rows].sort((a, b) => a.id.localeCompare(b.id)).map((r) => [r.id, r.state, r.documentId, r.parameter, r.useType, r.terrain, r.plotArea, r.roadWidth, r.value, r.valueText, r.unitSi, r.page, r.originalText, r.effectiveFrom, r.effectiveTo])
  return sha256(JSON.stringify(canon))
}

export function replayRules(args: {
  rows: StateRuleRow[]
  items: RuleItem[]
  last: { at: string; outcomes: Record<string, Outcome> } | null
  approvals: ApprovalRow[]
  /** Rules approved or changed since the last judged run. */
  changedRuleIds: string[]
  now: string
}): RulesReplayReport {
  const outcomes: Record<string, Outcome> = {}
  for (const it of args.items) outcomes[it.id] = outcomeFor(args.rows, it)
  const from = args.last?.at ?? ''
  const reviewed = (ruleId: string) => args.approvals.find((a) => a.ruleId === ruleId && !!a.reviewer && a.at > from && a.at <= args.now) ?? null

  const changes: ItemChange[] = []
  const correctToNotCorrect: string[] = []
  for (const it of args.items) {
    const before = args.last?.outcomes[it.id]
    const after = outcomes[it.id]!
    if (!before) continue
    if (key(before) !== key(after)) {
      const ruleIds = [...new Set([before.ruleId, after.ruleId].filter((x): x is string => !!x))]
      const explainedBy = ruleIds.map(reviewed).find((x) => x) ?? null
      changes.push({ itemId: it.id, before, after, ruleIds, explainedBy })
    }
    if (before.verdict === 'correct' && after.verdict !== 'correct') correctToNotCorrect.push(it.id)
  }

  const perRule = args.changedRuleIds.map((ruleId) => {
    const ex = args.items.filter((it) => outcomes[it.id]!.ruleId === ruleId)
    const notCorrect = ex.filter((it) => outcomes[it.id]!.verdict !== 'correct').length
    return { ruleId, exercising: ex.length, notCorrect, measured: ex.length >= MIN_EXERCISING_ITEMS }
  })
  const unexplained = changes.filter((c) => !c.explainedBy)
  const reasons: string[] = []
  if (unexplained.length) reasons.push(`${unexplained.length} unexplained outcome change(s)`)
  if (correctToNotCorrect.length) reasons.push(`${correctToNotCorrect.length} item(s) went from correct to not correct`)
  const notMeasured = perRule.filter((r) => !r.measured)
  if (notMeasured.length) reasons.push(`${notMeasured.length} changed rule(s) exercised by fewer than ${MIN_EXERCISING_ITEMS} items: not measured`)
  const wrongExercise = perRule.filter((r) => r.notCorrect > 0)
  if (wrongExercise.length) reasons.push(`${wrongExercise.length} changed rule(s) with an exercising item not correct`)

  return {
    rules: args.rows.length,
    items: args.items.length,
    rulesDataHash: rulesDataHash(args.rows),
    outcomes,
    changes,
    unexplained,
    correctToNotCorrect,
    perRule,
    coverage: perRule.length ? perRule.filter((r) => r.measured).length / perRule.length : null,
    dataContent: reasons.length === 0,
    reasons,
  }
}

/** Fields a RULE-PROBE writer may receive: the source page and the parameter name, never the rule row (RT4-02). */
export const RULE_PROBE_INPUT_FIELDS = ['documentId', 'documentName', 'page', 'pageText', 'parameter', 'state'] as const

export interface RuleProbeInput {
  documentId: string
  documentName: string
  page: number
  pageText: string
  parameter: string
  state: string
}

export function assertRuleProbeInput(input: Record<string, unknown>): RuleProbeInput {
  const extra = Object.keys(input).filter((k) => !(RULE_PROBE_INPUT_FIELDS as readonly string[]).includes(k))
  if (extra.length) throw new Error(`rule-probe input refused: fields ${extra.join(', ')} are not allowed (the writer never sees the rule row)`)
  for (const k of RULE_PROBE_INPUT_FIELDS) if (input[k] === undefined || input[k] === null || input[k] === '') throw new Error(`rule-probe input: ${k} is required`)
  return input as unknown as RuleProbeInput
}

/** Postgres numrange text, e.g. "[100,300)" or "(,50]" or "empty". */
export function parseRange(text: string | null): Band | null {
  if (text === null) return null
  const m = text.match(/^([[(])([^,]*),([^\])]*)([\])])$/)
  // "empty" (or anything unreadable) matches no plot, never "any plot".
  if (!m) return { lower: 0, upper: 0, lowerInclusive: false, upperInclusive: false }
  return { lower: m[2] === '' ? null : Number(m[2]), upper: m[3] === '' ? null : Number(m[3]), lowerInclusive: m[1] === '[', upperInclusive: m[4] === ']' }
}
