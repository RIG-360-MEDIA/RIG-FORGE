/**
 * Numeric verifier, layer 1, in code (invariant I-4; gaps D6, D3; client
 * brief step 4: "any figure in the answer must appear in a cited passage; if
 * not, remove it and say the figure was not found").
 *
 * After the answer is written, every figure in it is looked up, after
 * normalisation (Devanagari digits, "1,200" = "1200", "1.50" = "1.5", "1:1.5"
 * ratios, %, m, sq m), in the passages the same sentence (or table row, or
 * bullet) cites. A figure is also allowed when it is:
 *   - a number in the user's question, or the plot area in sq yd / sq ft as
 *     the prompt gave it (plotUnits in answer.ts);
 *   - a findRule result (lib/rules/find-rule.ts), passed in as ruleValues;
 *   - simple arithmetic on allowed figures of the same sentence or the
 *     question, checked here (a × b, a% of b), to the precision written.
 * A sentence with any other figure is replaced with "figure not found in the
 * cited document"; a table cell likewise. Nothing unverified is shown.
 *
 * Not figures, so not checked: citation marks [n], list numbers, years,
 * dates (07.01.2022, 07 Jan 2022), clause numbers (3.2.4.1, "Table 8",
 * "Note 2"), labels that end in a number ("Side-1"), ordinals ("1st").
 */
import { normaliseDigits } from '@/lib/privacy/sensitive'

import { analyzeQuery } from './query-match'

export const FIGURE_NOT_FOUND = 'figure not found in the cited document'
export const FIGURE_NOT_FOUND_HI = 'आंकड़ा उद्धृत दस्तावेज़ में नहीं मिला (figure not found in the cited document)'

/** What a passage offers as figures: its text and, when the row was read, the row. */
export interface NumberSource {
  text: string
  values?: string
  matchedRow?: string
}

export interface VerifyInput {
  answer: string
  /** The passages the model was shown, in order: [n] is passages[n - 1]. */
  passages: NumberSource[]
  question: string
  /** Values returned by findRule for this question (lib/rules/find-rule.ts). */
  ruleValues?: number[]
}

export interface UnverifiedFigure {
  figure: string
  /** The sentence or table cell it is in. */
  where: string
}

export interface VerifyResult {
  text: string
  /** Figures that were not found, with where they were; their sentences / cells were replaced. */
  removed: UnverifiedFigure[]
  /** Figures that were checked and found. */
  verified: number
}

const MONTHS = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|फ़?रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)\.?`

/** Spans that hold digits but are not figures: replaced by spaces before figures are read. */
const NOT_FIGURES: RegExp[] = [
  /\[\d{1,2}\]/g, // citations
  /(?<![\d.])\d{1,2}[.\/-]\d{1,2}[.\/-](?:19|20)\d{2}(?!\d)/g, // 07.01.2022
  new RegExp(String.raw`(?<!\d)\d{1,2}(?:st|nd|rd|th)?\s+${MONTHS},?\s+(?:19|20)\d{2}(?!\d)`, 'giu'), // 07 Jan 2022
  new RegExp(String.raw`${MONTHS}\s+\d{1,2},\s+(?:19|20)\d{2}(?!\d)`, 'giu'), // Jan 7, 2022
  /(?<![\d.])\d+(?:\.\d+){2,}(?![\d])/g, // clause 3.2.4.1
  /(?<![\p{L}])(?:table|clause|section|sub-?section|part|chapter|annex(?:ure)?|appendix|schedule|vol(?:ume)?\.?|rule|regulation|para(?:graph)?|item|note|row|step|phase|serial|sr\.?|s\.\s?no\.?|no\.|category|zone|sector|ward|figure|fig\.?|सारणी|तालिका|नियम|प्रस्तर|धारा|अध्याय|क्रम(?:ांक)?|टिप्पणी)\s*[-:#]?\s*\(?[\divx]+(?:\.\d+)?\)?[a-z]?/giu,
  /(?<=[\p{L}])-?\d+(?:\.\d+)?/gu, // Side-1, H1: label digits (LABEL_DIGITS)
  /(?<![\d.,])\d+(?:st|nd|rd|th)\b/gi, // ordinals
  /^\s*\d+[.)]\s/gm, // list numbers
]

/** A figure as written, with its value. */
interface Fig { raw: string; value: number; decimals: number }

const FIGURE = /(?<![\d.,])(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?(?![\d])/g

function prepare(text: string): string {
  return normaliseDigits(text.normalize('NFC'))
}

function figuresIn(text: string, opts: { skipNonFigures: boolean; skipYears: boolean }): Fig[] {
  let t = prepare(text)
  if (opts.skipNonFigures && verifyEquivOn()) t = t.replace(FILE_NAMES, (m) => ' '.repeat(m.length))
  if (opts.skipNonFigures) for (const re of NOT_FIGURES) t = t.replace(re, (m) => ' '.repeat(m.length))
  const out: Fig[] = []
  for (const m of t.matchAll(FIGURE)) {
    const raw = m[0]
    const value = Number(raw.replace(/,/g, ''))
    if (!Number.isFinite(value)) continue
    if (opts.skipYears && /^(?:19|20)\d{2}$/.test(raw)) {
      // A year, unless a unit follows ("2000 sq m", "1950 m").
      const after = t.slice((m.index ?? 0) + raw.length, (m.index ?? 0) + raw.length + 8)
      if (!/^\s*(?:sq|square|m\b|m²|mt|metre|meter|%|ft|वर्ग|मी)/i.test(after)) continue
    }
    out.push({ raw, value, decimals: raw.includes('.') ? raw.split('.')[1]!.length : 0 })
  }
  return out
}

/** Every number printed in a passage (its text, its read row), as values. */
function passageValues(p: NumberSource): number[] {
  // Label digits ("Side-2", "एफ0ए0आर0") are not figures in a passage either:
  // "Side-2" must not let "2.0 m" through.
  const text = `${p.text}\n${p.values ?? ''}\n${p.matchedRow ?? ''}`.replace(LABEL_DIGITS, (m) => ' '.repeat(m.length))
  return figuresIn(text, { skipNonFigures: false, skipYears: false }).map((f) => f.value)
}

const LABEL_DIGITS = /(?<=[\p{L}])-?\d+(?:\.\d+)?/gu

/**
 * RAG_VERIFY_EQUIV=1 (default off): the same quantity written another way is
 * the same figure. A table's "130 %" may be written as the ratio 1.3 (FAR),
 * and "1 car space for every 2 flats" as 0.5 per flat. Without it the whole
 * sentence was replaced with "figure not found" although the figure was right
 * (diagnosis 2026-12-18: 4 of 27 live written answers had a blank or
 * "figure not found" headline above the correct figures).
 */
export function verifyEquivOn(raw: string | undefined = process.env.RAG_VERIFY_EQUIV): boolean {
  const v = raw?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** Figures a passage prints as a percentage ("130 %", "50%", "50 प्रतिशत"), as values. */
function passagePercents(p: NumberSource): number[] {
  const text = `${p.text}\n${p.values ?? ''}\n${p.matchedRow ?? ''}`
  const out: number[] = []
  for (const m of prepare(text).matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)\s*(?:%|per\s?cent|percent|प्रतिशत)/giu)) out.push(Number(m[1]))
  return out
}

/** File names hold digits that are not figures ("News20170615_172947.pdf"): only with RAG_VERIFY_EQUIV. */
const FILE_NAMES = /\S+\.(?:pdf|docx?|xlsx?|jpe?g|png)\b/gi

/** The sentence converts units ("50 acres, about 20.23 ha"): only with RAG_VERIFY_EQUIV. */
const CONVERTS = /≈|~|\bapprox|\babout\b|\bconvert|\bacres?\b|\bhectares?\b|\bha\b|\bsq\.?\s?ft\b|\bfe+t\b|\bfoot\b|\bsq\.?\s?yd\b|\byards?\b|\bsqm\b|एकड़|हेक्टेयर|फुट|वर्ग\s?गज/iu
/** Exact unit factors, both ways (acre-hectare, foot-metre, sq ft-sq m, sq yd-sq m). */
const UNIT_FACTORS = [0.40468564224, 1 / 0.40468564224, 0.3048, 1 / 0.3048, 0.09290304, 1 / 0.09290304, 0.83612736, 1 / 0.83612736, 0.9144, 1 / 0.9144]

/** The sentence shows a division or a restatement ("i.e. 0.5 per flat"): only with RAG_VERIFY_EQUIV. */
const RESTATES = /÷|\bdivid|\bi\.e\b|\bthat is\b|\bper\b|\+|\bplus\b|\bsum\b|\btotal\b|\bequivalent\b|\bor\b|के बराबर|यानी/iu

/** The sentence shows a sum: only then can a figure be arithmetic on others. */
const ARITHMETIC = /[×*=]|(?<![\p{L}])x(?=\s*\d)|%\s*of\b|\btimes\b|गुणा|प्रतिशत\s*(?:का|की)/iu

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** c, as written to `decimals` places, is x rounded. */
const roundsTo = (c: Fig, x: number) => Math.abs(c.value - x) <= 0.5 * 10 ** -c.decimals + 1e-9

/** Numbers the question gives, and the plot area in the other units the prompt gave. */
function questionValues(question: string): number[] {
  const vals = figuresIn(question, { skipNonFigures: false, skipYears: false }).map((f) => f.value)
  const area = analyzeQuery(question).area
  if (area !== null) vals.push(area, Math.round(area), Math.round(area / 0.83612736), Math.round(area / 0.09290304))
  return vals
}

function citationsIn(text: string): number[] {
  return [...text.matchAll(/[[【](\d{1,2})[\]】]/g)].map((m) => Number(m[1]))
}

/** Sentences of a line, each with its start offset. Abbreviations and decimals do not end a sentence. */
export function sentencesOf(line: string): string[] {
  const out: string[] = []
  let start = 0
  const ends = /[.!?।](?=\s+\S|\s*$)/g
  for (const m of line.matchAll(ends)) {
    const at = m.index ?? 0
    const before = line.slice(Math.max(start, at - 8), at)
    // "2. Side-2: ..." : a list number, not a sentence.
    if (/^\s*(?:[-*+]\s+)?\d+$/.test(line.slice(start, at))) continue
    if (/(?:\bsq|\bno|\bvol|\bmax|\bmin|\bapprox|\bvs|\be\.g|\bi\.e|\bcl|\bnos|\bm|\bmt|\bft|\bsr|\bs|\bdr|\bfig|\betc|\bviz|\bresp)$/i.test(before) && m[0] === '.') continue
    out.push(line.slice(start, at + 1))
    start = at + 1
  }
  if (start < line.length) out.push(line.slice(start))
  return out.filter((s) => s.length > 0)
}

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isSeparator = (line: string) => isTableLine(line) && line.replace(/[|\s:-]/g, '') === ''

interface Context {
  passages: number[][]
  /** Per passage: figures printed as a percentage (RAG_VERIFY_EQUIV: 130 % is also 1.3). */
  percents: number[][]
  /** Figures shown to be computed from verified ones in this answer (RAG_VERIFY_EQUIV); a headline may repeat them. */
  learned: number[]
  /** Passages cited anywhere in the answer. */
  answerCited: number[]
  global: number[]
}

/** The figures in `unit` that are not allowed. `cited` are the passage numbers that apply to it. */
function unverifiedIn(unit: string, cited: number[], ctx: Context): { bad: Fig[]; good: number } {
  const figs = figuresIn(unit, { skipNonFigures: true, skipYears: true })
  if (!figs.length) return { bad: [], good: 0 }
  const from = cited.length ? cited : ctx.answerCited
  const pool: number[] = []
  for (const n of from) for (const v of ctx.passages[n - 1] ?? []) pool.push(v)
  pool.push(...ctx.global)
  const equiv = verifyEquivOn()
  if (equiv) for (const n of from) for (const pc of ctx.percents[n - 1] ?? []) pool.push(pc / 100)
  if (equiv) pool.push(...ctx.learned)
  const ok = (f: Fig) => pool.some((v) => same(v, f.value))
  const good = figs.filter(ok)
  // Arithmetic on allowed figures of this unit or the question: a × b, a% of b.
  // Only where the sentence shows a sum ("×", "=", "% of"): otherwise "rear
  // 6.0 m" would pass as 3.0 × 2.
  const operands = [...new Set([...good.map((f) => f.value), ...ctx.global, ...(equiv ? ctx.learned : [])])]
  const sums = ARITHMETIC.test(unit)
  const restates = equiv && RESTATES.test(unit)
  const converts = equiv && CONVERTS.test(unit)
  const derived = (c: Fig) =>
    (sums && operands.some((a, i) => operands.some((b, j) => i !== j && (roundsTo(c, a * b) || roundsTo(c, (a * b) / 100))))) ||
    (restates && operands.some((a, i) => operands.some((b, j) => i !== j && b !== 0 && (roundsTo(c, a / b) || roundsTo(c, a + b))))) ||
    (converts && operands.some((a) => UNIT_FACTORS.some((k) => roundsTo(c, a * k))))
  const bad = figs.filter((f) => !ok(f) && !derived(f))
  // Remember what was computed from verified figures: the headline may state it without the sum.
  if (equiv) for (const f of figs) if (!ok(f) && !bad.includes(f)) ctx.learned.push(f.value)
  return { bad, good: figs.length - bad.length }
}

/** The line's leading markdown and its label ("- Base FAR:"), kept when the rest is replaced. */
function keptPrefix(sentence: string): string {
  const m = /^(\s*(?:[-*+]\s+|\d+[.)]\s+|>\s+)?)((?:\*\*|__)?[^:\n]{1,60}?:(?:\*\*|__)?\s+)?/.exec(sentence)
  // A label holds no figure ("Side-2:" yes, "FAR 2.0:" no).
  const label = m?.[2] && !figuresIn(m[2], { skipNonFigures: true, skipYears: true }).length ? m[2] : ''
  return `${m?.[1] ?? ''}${label}`
}

/**
 * Check every figure in `answer` against the passages its sentences cite;
 * replace each sentence (or table cell) holding a figure that is not found.
 */
export function verifyAnswerNumbers(input: VerifyInput): VerifyResult {
  const result = checkNumbers(input)
  if (result.removed.length) console.warn('[rag] figures not in the cited passages were removed:', result.removed.map((r) => r.figure).join(', '))
  return result
}

function checkNumbers(input: VerifyInput): VerifyResult {
  if (!verifyEquivOn()) return checkOnce(input, [])
  // RAG_VERIFY_EQUIV: a first pass learns which figures are computed from verified ones (the worked
  // example), a second lets the headline state them without repeating the sum.
  return checkOnce(input, checkOnce(input, []).learned)
}

function checkOnce(input: VerifyInput, learned: number[]): VerifyResult & { learned: number[] } {
  const hindi = /\p{Script=Devanagari}/u.test(input.question)
  const notFound = hindi ? FIGURE_NOT_FOUND_HI : FIGURE_NOT_FOUND
  const ctx: Context = {
    passages: input.passages.map(passageValues),
    percents: input.passages.map(passagePercents),
    learned: [...learned],
    answerCited: [...new Set(citationsIn(input.answer))].filter((n) => n >= 1 && n <= input.passages.length),
    global: [...questionValues(input.question), ...(input.ruleValues ?? [])],
  }
  const removed: UnverifiedFigure[] = []
  let verified = 0
  const lines = input.answer.split('\n')
  const out = lines.map((line, i) => {
    if (isSeparator(line)) return line
    if (isTableLine(line)) {
      // The row before a separator line is the header: labels, not figures.
      const isHeader = i + 1 < lines.length && isSeparator(lines[i + 1]!)
      if (isHeader) return line
      const rowCites = citationsIn(line)
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
      let changed = false
      const fixed = cells.map((cell) => {
        const own = citationsIn(cell)
        const { bad, good } = unverifiedIn(cell, own.length ? own : rowCites, ctx)
        verified += good
        if (!bad.length) return cell
        changed = true
        removed.push(...bad.map((f) => ({ figure: f.raw, where: cell.trim() })))
        return ` ${notFound} `
      })
      return changed ? `| ${fixed.map((c) => c.trim()).join(' | ')} |` : line
    }
    const lineCites = citationsIn(line)
    const sentences = sentencesOf(line)
    let changed = false
    const fixed = sentences.map((s, k) => {
      const own = citationsIn(s)
      const { bad, good } = unverifiedIn(s, own.length ? own : lineCites, ctx)
      verified += good
      if (!bad.length) return s
      changed = true
      removed.push(...bad.map((f) => ({ figure: f.raw, where: s.trim() })))
      const lead = k === 0 ? keptPrefix(s) : ' '
      return `${lead}${capitalise(notFound, lead)}.`
    })
    return changed ? fixed.join('') : line
  })
  return { text: out.join('\n'), removed, verified, learned: ctx.learned }
}

/** Capitalised at the start of a sentence, lower case after a label. */
function capitalise(s: string, lead: string): string {
  return /:\s*(?:\*\*|__)?\s*$/.test(lead) ? s : s.charAt(0).toUpperCase() + s.slice(1)
}

/** The figures in `answer` not found in the passages their sentences cite (nothing is changed). For the acceptance checks. */
export function unverifiedFigures(input: VerifyInput): UnverifiedFigure[] {
  return checkNumbers(input).removed
}

/** The figures in answer text (citations, dates, clause numbers, years skipped). Shared with verifier v2 (lib/rag/answer-v2/verify-v2.ts). */
export function answerFigures(text: string): Array<{ raw: string; value: number; decimals: number }> {
  return figuresIn(text, { skipNonFigures: true, skipYears: true })
}

/** Every number printed in a text, label digits ("Side-2") left out. Shared with verifier v2. */
export function printedNumbers(text: string): number[] {
  return figuresIn(text.replace(LABEL_DIGITS, (m) => ' '.repeat(m.length)), { skipNonFigures: false, skipYears: false }).map((f) => f.value)
}
