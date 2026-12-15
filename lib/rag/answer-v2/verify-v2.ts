/**
 * Verifier v2: figure check by row and by tool output (plan ST5.09.03, K21;
 * RC-V1, gaps D3, D6; metrics M-GEN-05, M-GEN-07).
 *
 * v1 (lib/rag/verify-numbers.ts) looked a figure up anywhere in the cited
 * passage and replaced the sentence when it was not found. That blanked
 * correct answers (34 "Figure not found") and passed a wrong-column 10%
 * because "10" was printed somewhere in the passage. v2:
 *
 * - a figure is confirmed when it equals (after normalisation) a cell of the
 *   cited row whose column is the parameter the sentence talks about, or an
 *   approved rule value, or a calculator output, or a figure of the question,
 *   or arithmetic on confirmed figures that the verifier re-computes (a
 *   derived figure is not invented, M-GEN-05 / N4);
 * - when the cited row has a cell for the sentence's parameter, only that
 *   column counts: the same number in another column or elsewhere in the
 *   passage is a column mismatch;
 * - an unconfirmed figure is FLAGGED, never deleted: it stays, with a visible
 *   "unconfirmed" label;
 * - a flagged figure is never the headline (RT1-19): when the headline
 *   figure is unconfirmed after the one repair pass, the answer opens with an
 *   informed abstention and the figure moves to a labelled "could not
 *   verify" note.
 */
import { answerFigures, printedNumbers, sentencesOf } from '../verify-numbers'
import { normaliseNumbers } from './units'

export interface V2Passage {
  text: string
  /** The applicable row, read against its column labels ("Ground coverage 60%, Base FAR 1.25"). */
  values?: string
  /** The row as printed. */
  matchedRow?: string
}

export interface VerifyV2Input {
  answer: string
  /** The passages the model was shown, in order: [n] is passages[n - 1]. */
  passages: V2Passage[]
  question: string
  ruleValues?: number[]
  /** Values the calculator computed for this answer (calculator.ts). */
  calcOutputs?: number[]
}

export type FlagReason = 'column_mismatch' | 'not_in_cited_row' | 'not_in_cited_source' | 'no_citation'
export type FigureOrigin = 'cited_row' | 'cited_text' | 'rule' | 'calculator' | 'question' | 'derived'

export interface FigureCheck {
  figure: string
  value: number
  /** The sentence or table cell it is in. */
  where: string
  headline: boolean
  origin?: FigureOrigin
  flag?: FlagReason
  /** What the row gives for the parameter, when it is a mismatch. */
  expected?: string
}

export interface VerifyV2Result {
  text: string
  figures: FigureCheck[]
  flags: FigureCheck[]
  headlineFlagged: boolean
  /** as_is: nothing flagged; labelled: non-headline flags labelled; abstain: headline unconfirmed, shape switched. */
  shape: 'as_is' | 'labelled' | 'abstain'
  /** The verifier could not run: every figure is shown as unverified. */
  unverified?: boolean
}

// ─── Parameters ────────────────────────────────────────────────────────────

type Param = 'coverage' | 'far' | 'setback' | 'height' | 'parking'
const PARAMS: Array<[Param, RegExp]> = [
  ['coverage', /coverage|भू-?\s?आच्छादन|आच्छादन|कवरेज/iu],
  ['far', /\bf\.?\s?a\.?\s?r\b|\bfsi\b|floor area ratio|एफ\.?\s?ए\.?\s?आर|तल क्षेत्र अनुपात/iu],
  ['setback', /\bset-?backs?\b|\bfront\b|\brear\b|\bside(?:-?\d)?\b|सेटबैक|अग्र|पृष्ठ|पार्श्व/iu],
  ['height', /\bheight\b|ऊँचाई|ऊंचाई/iu],
  ['parking', /parking|\becs\b|पार्किंग/iu],
]
function paramsIn(text: string): Param[] {
  return PARAMS.filter(([, re]) => re.test(text)).map(([p]) => p)
}

interface Cell { label: string; value: number; param: Param | null }

/** "Ground coverage 60%, Base FAR 1.25, Side-1: 3.0 m" as labelled cells. */
export function rowCells(values: string | undefined): Cell[] {
  if (!values) return []
  const out: Cell[] = []
  for (const part of normaliseNumbers(values).split(/,\s+(?=[^\d\s])/)) {
    const m = /^(.*?)(?::\s*|\s+)(\d+(?:\.\d+)?)\s*(?:%|m|sq\.?\s?m|ecs)?\s*$/iu.exec(part.trim())
    if (!m) continue
    const label = m[1]!.trim()
    const ps = paramsIn(label)
    out.push({ label, value: Number(m[2]), param: ps.length === 1 ? ps[0]! : ps[0] ?? null })
  }
  return out
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
const roundsTo = (raw: { value: number; decimals: number }, x: number) => Math.abs(raw.value - x) <= 0.5 * 10 ** -raw.decimals + 1e-9
const ARITH = /[×*=+]|(?<![\p{L}])x(?=\s*\d)|%\s*of\b|\btimes\b|गुणा/iu
const FAR_X100 = /(?:f\.?\s?a\.?\s?r|fsi)[^|\n]{0,30}(?:x\s?100|×\s?100)|(?:x\s?100|×\s?100)[^|\n]{0,20}(?:f\.?\s?a\.?\s?r|fsi)/i

function citationsIn(text: string): number[] {
  return [...text.matchAll(/[[【](\d{1,2})[\]】]/g)].map((m) => Number(m[1]))
}

interface Ctx {
  passages: V2Passage[]
  answerCited: number[]
  question: number[]
  rules: number[]
  calc: number[]
}

function checkUnit(unit: string, cites: number[], ctx: Ctx, headline: boolean): FigureCheck[] {
  const figs = answerFigures(unit)
  if (!figs.length) return []
  const from = (cites.length ? cites : ctx.answerCited).filter((n) => n >= 1 && n <= ctx.passages.length)
  const ps = from.map((n) => ctx.passages[n - 1]!)
  const cells = ps.flatMap((p) => rowCells(p.values))
  const rowNums = ps.flatMap((p) => [...cells.map((c) => c.value), ...printedNumbers(p.matchedRow ?? '')])
  const textNums = ps.flatMap((p) => {
    const nums = printedNumbers(normaliseNumbers(p.text))
    return FAR_X100.test(p.text) ? [...nums, ...nums.map((x) => x / 100)] : nums
  })
  const topics = paramsIn(unit)
  const topic = topics.length === 1 ? topics[0]! : null
  const where = unit.trim().slice(0, 300)
  const out: FigureCheck[] = []
  const confirmed: number[] = []
  const pending: Array<{ f: (typeof figs)[number]; check: FigureCheck }> = []
  for (const f of figs) {
    const base: FigureCheck = { figure: f.raw, value: f.value, where, headline }
    const ok = (origin: FigureOrigin) => { confirmed.push(f.value); out.push({ ...base, origin }) }
    if (ctx.calc.some((v) => same(v, f.value))) { ok('calculator'); continue }
    if (ctx.rules.some((v) => same(v, f.value))) { ok('rule'); continue }
    if (ctx.question.some((v) => same(v, f.value))) { ok('question'); continue }
    if (!ps.length) { pending.push({ f, check: { ...base, flag: 'no_citation' } }); continue }
    const topicCells = topic ? cells.filter((c) => c.param === topic) : []
    if (topicCells.length) {
      if (topicCells.some((c) => same(c.value, f.value))) { ok('cited_row'); continue }
      const elsewhere = rowNums.some((v) => same(v, f.value)) || textNums.some((v) => same(v, f.value))
      pending.push({ f, check: { ...base, flag: elsewhere ? 'column_mismatch' : 'not_in_cited_row', expected: topicCells.map((c) => `${c.label} ${c.value}`).join(', ') } })
      continue
    }
    if (rowNums.some((v) => same(v, f.value))) { ok('cited_row'); continue }
    if (textNums.some((v) => same(v, f.value))) { ok('cited_text'); continue }
    pending.push({ f, check: { ...base, flag: 'not_in_cited_source' } })
  }
  // Derived figures: arithmetic the sentence shows, on confirmed figures or
  // figures of the question, re-computed here.
  const operands = [...new Set([...confirmed, ...ctx.question, ...ctx.calc, ...ctx.rules])]
  const sums = ARITH.test(unit)
  for (const { f, check } of pending) {
    const derived = sums && check.flag !== 'column_mismatch' && operands.some((a, i) => operands.some((b, j) => i !== j && (
      roundsTo(f, a * b) || roundsTo(f, (a * b) / 100) || roundsTo(f, a + b))))
    out.push(derived ? { ...check, flag: undefined, origin: 'derived' } : check)
  }
  return out
}

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isSeparator = (line: string) => isTableLine(line) && line.replace(/[|\s:-]/g, '') === ''
const isHeading = (line: string) => /^\s*(?:#{1,6}\s|\*\*[^*]+\*\*\s*:?\s*$|__[^_]+__\s*$)/.test(line)

/** Index of the line that holds the answer's headline (first line of prose after any heading). */
function headlineLine(lines: string[]): number {
  return lines.findIndex((l) => l.trim() !== '' && !isHeading(l) && !isTableLine(l))
}

function questionNumbers(question: string): number[] {
  return printedNumbers(normaliseNumbers(question))
}

/** Every figure of the answer, checked; nothing is changed. */
export function checkFiguresV2(input: VerifyV2Input): FigureCheck[] {
  const ctx: Ctx = {
    passages: input.passages,
    answerCited: [...new Set(citationsIn(input.answer))].filter((n) => n >= 1 && n <= input.passages.length),
    question: questionNumbers(input.question),
    rules: input.ruleValues ?? [],
    calc: input.calcOutputs ?? [],
  }
  const lines = input.answer.split('\n')
  const head = headlineLine(lines)
  const out: FigureCheck[] = []
  lines.forEach((line, i) => {
    if (isSeparator(line)) return
    if (isTableLine(line)) {
      if (i + 1 < lines.length && isSeparator(lines[i + 1]!)) return
      const rowCites = citationsIn(line)
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
      // A cell's parameter is its column heading when the cell has none.
      const header = lines.slice(0, i).reverse().find((l, k, arr) => isTableLine(l) && arr[k - 1] !== undefined && isSeparator(arr[k - 1]!))
      const heads = header ? header.trim().replace(/^\|/, '').replace(/\|$/, '').split('|') : []
      cells.forEach((cell, k) => {
        const own = citationsIn(cell)
        const unit = paramsIn(cell).length ? cell : `${heads[k] ?? ''} ${cell}`
        out.push(...checkUnit(unit, own.length ? own : rowCites, ctx, false).map((c) => ({ ...c, where: cell.trim() })))
      })
      return
    }
    const lineCites = citationsIn(line)
    sentencesOf(line).forEach((s, k) => {
      const own = citationsIn(s)
      out.push(...checkUnit(s, own.length ? own : lineCites, ctx, i === head && k < 2))
    })
  })
  return out
}

const REASON: Record<FlagReason, string> = {
  column_mismatch: 'not the cited row\'s figure for this column',
  not_in_cited_row: 'not in the cited row',
  not_in_cited_source: 'not found in the cited document',
  no_citation: 'no source cited',
}
const REASON_HI: Record<FlagReason, string> = {
  column_mismatch: 'उद्धृत पंक्ति में इस कॉलम का आँकड़ा नहीं',
  not_in_cited_row: 'उद्धृत पंक्ति में नहीं',
  not_in_cited_source: 'उद्धृत दस्तावेज़ में नहीं मिला',
  no_citation: 'कोई स्रोत उद्धृत नहीं',
}

export function unconfirmedLabel(reasons: FlagReason[], hindi: boolean): string {
  const why = [...new Set(reasons)].map((r) => (hindi ? REASON_HI : REASON)[r]).join('; ')
  return hindi ? ` _(अपुष्ट आँकड़ा: ${why})_` : ` _(unconfirmed figure: ${why})_`
}

/** The flags as reasons for the one repair pass. */
export function repairIssues(flags: FigureCheck[]): string[] {
  return flags.map((f) => `"${f.figure}" in "${f.where.slice(0, 160)}": ${REASON[f.flag!]}${f.expected ? ` (the cited row gives ${f.expected})` : ''}`)
}

/** Label every flagged figure in place; switch the shape when the headline is flagged. Nothing is removed. */
export function verifyV2(input: VerifyV2Input): VerifyV2Result {
  const figures = checkFiguresV2(input)
  const flags = figures.filter((f) => f.flag)
  if (!flags.length) return { text: input.answer, figures, flags, headlineFlagged: false, shape: 'as_is' }
  const hindi = /\p{Script=Devanagari}/u.test(input.question)
  const byWhere = new Map<string, FlagReason[]>()
  for (const f of flags) byWhere.set(f.where, [...(byWhere.get(f.where) ?? []), f.flag!])
  const lines = input.answer.split('\n')
  const labelled = lines.map((line) => {
    let out = line
    for (const [where, reasons] of byWhere) {
      if (!where || !out.includes(where)) continue
      const label = unconfirmedLabel(reasons, hindi)
      if (out.includes(where + label)) continue
      out = isTableLine(out)
        ? out.replace(where, `${where} (${hindi ? 'अपुष्ट' : 'unconfirmed'})`)
        : out.replace(where, `${where}${label}`)
    }
    return out
  })
  const headlineFlagged = flags.some((f) => f.headline)
  if (!headlineFlagged) return { text: labelled.join('\n'), figures, flags, headlineFlagged, shape: 'labelled' }
  // RT1-19: the unconfirmed headline becomes a labelled note; the answer opens with an informed abstention.
  const head = headlineLine(lines)
  const note = labelled[head]!.trim()
  const rest = labelled.filter((_, i) => i !== head).join('\n').trim()
  const opener = hindi
    ? 'उद्धृत तालिका की पंक्ति से इस स्थिति का आँकड़ा पुष्ट नहीं हो सका, इसलिए इसे उत्तर के रूप में नहीं दिया जा रहा। नीचे दिए किसी भी आँकड़े पर भरोसा करने से पहले उद्धृत तालिका देखें।'
    : 'The figure for this case could not be confirmed against the cited table row, so it is not given as the answer. Check the cited table before relying on any figure below.'
  const noteHead = hindi ? '**पुष्ट नहीं हो सका:**' : '**Could not verify:**'
  return {
    text: [opener, rest, `${noteHead} ${note}`].filter(Boolean).join('\n\n'),
    figures,
    flags,
    headlineFlagged,
    shape: 'abstain',
  }
}

/** verifyV2, but a verifier failure never hides or blocks the answer: it is shown labelled unverified. */
export function verifyV2Safe(input: VerifyV2Input, run: (i: VerifyV2Input) => VerifyV2Result = verifyV2): VerifyV2Result {
  try {
    return run(input)
  } catch (e) {
    console.warn('[rag] verifier v2 failed:', e instanceof Error ? e.message : e)
    const hindi = /\p{Script=Devanagari}/u.test(input.question)
    const note = hindi
      ? '_इस उत्तर के आँकड़े जाँचे नहीं जा सके (सत्यापन उपलब्ध नहीं): इन्हें अपुष्ट मानें।_'
      : '_The figures in this answer could not be checked (verifier unavailable): treat them as unverified._'
    return { text: `${input.answer}\n\n${note}`, figures: [], flags: [], headlineFlagged: false, shape: 'labelled', unverified: true }
  }
}

/**
 * The one repair pass (plan ST5.09.03 c): flags go to `repair` once; its
 * reply is verified again and shown (labelled or shape-switched). A repair
 * that fails or returns nothing leaves the first draft, labelled.
 */
export async function verifyWithRepair(
  input: VerifyV2Input,
  repair: (issues: string[]) => Promise<string | null>,
): Promise<VerifyV2Result & { repaired: boolean }> {
  const first = verifyV2Safe(input)
  if (!first.flags.length || first.unverified) return { ...first, repaired: false }
  let fixed: string | null = null
  try {
    fixed = await repair(repairIssues(first.flags))
  } catch {
    fixed = null
  }
  if (!fixed || !fixed.trim()) return { ...first, repaired: false }
  return { ...verifyV2Safe({ ...input, answer: fixed }), repaired: true }
}

// ─── Guard metrics (M-GEN-05, M-GEN-07; TH-28 (a) deterministic checks) ───

export interface GuardCounts {
  /** Figures of the draft missing from the shown answer (must be 0). */
  deletions: string[]
  /** The headline figure is flagged and still shown as the answer (must be 0). */
  unverifiedHeadline: boolean
  /** Figures in no cited passage and no tool output, and not a re-computed derived figure. */
  invented: string[]
}

export function guardCounts(draft: string, shown: VerifyV2Result): GuardCounts {
  const shownFigs = answerFigures(shown.text).map((f) => f.value)
  const deletions = answerFigures(draft).filter((f) => !shownFigs.some((v) => same(v, f.value))).map((f) => f.raw)
  return {
    deletions,
    unverifiedHeadline: shown.headlineFlagged && shown.shape !== 'abstain',
    invented: shown.flags.filter((f) => f.flag === 'not_in_cited_source' || f.flag === 'no_citation').map((f) => f.figure),
  }
}
