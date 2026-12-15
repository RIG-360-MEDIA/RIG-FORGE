/**
 * Sufficiency check and one rewrite-or-widen (plan S5.04, K16/K17/K15).
 *
 * After retrieval, decide in code whether the passages can answer the
 * question, instead of asking the answer prompt to abstain (R3 2.3;
 * Sufficient Context, Joren et al.). This is arm R of experiment E11: a rule
 * on the retrieval scores and on whether the search matched every part of
 * the question. Arm L (a model yes/no call) is the E11 bake-off.
 *
 * The loop runs at most ONE extra retrieval (a widened or rewritten search),
 * re-checks once, then answers or abstains with the closest sources listed
 * (never an answer from memory: gap D2). A check that throws counts as
 * sufficient and is flagged (plan 5, failure row).
 */
import type { QuestionClass } from './route-classes'

/** What the check needs from a passage (RagPassage satisfies it). */
export interface SufficiencyPassage {
  score: number
  fileName: string
  values?: string
  matchedRow?: string
  section?: string
  docStatus?: string
  superseded?: boolean
  page?: number
  year?: number
}

export interface SufficiencyInput {
  passages: SufficiencyPassage[]
  /** The search matched every part of the question (RagRetrieval.allMatched). */
  allMatched: boolean
  /** What every passage had to satisfy; null when the question named nothing. */
  requirement: string | null
  /** Parts no row was found for (RagRetrieval.missing). */
  missing?: string
  questionClass?: QuestionClass
}

export interface SufficiencyConfig {
  /** The best passage must score at least this. */
  minTopScore: number
  /** At least `minSupporting` passages must score at least `supportScore`. */
  supportScore: number
  minSupporting: number
}

export interface SufficiencyResult {
  sufficient: boolean
  /** 0..1, higher = more likely sufficient (reported for ECE, M-ECE). */
  score: number
  reasons: string[]
}

const num = (v: string | undefined, d: number) => {
  const n = Number(v)
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) ? n : d
}

/** Thresholds from the environment; defaults match the current score scale (RAG_MIN_SCORE 0.5). */
export function sufficiencyConfig(env: Record<string, string | undefined> = process.env): SufficiencyConfig {
  return {
    minTopScore: num(env.RAG_SUFFICIENCY_MIN_TOP, 0.5),
    supportScore: num(env.RAG_SUFFICIENCY_SUPPORT, 0.45),
    minSupporting: Math.max(1, Math.round(num(env.RAG_SUFFICIENCY_MIN_SUPPORTING, 1))),
  }
}

const NUMERIC: ReadonlySet<QuestionClass> = new Set(['table_rule', 'calculation'])

/** The rule arm: answer or not, from the retrieval alone. */
export function checkSufficiency(input: SufficiencyInput, cfg: SufficiencyConfig = sufficiencyConfig()): SufficiencyResult {
  const reasons: string[] = []
  const ps = input.passages
  if (!ps.length) return { sufficient: false, score: 0, reasons: ['no-passages'] }
  const top = Math.max(...ps.map((p) => (Number.isFinite(p.score) ? p.score : 0)))
  const supporting = ps.filter((p) => p.score >= cfg.supportScore).length
  const rowRead = ps.some((p) => !!(p.values || p.matchedRow))
  let score = Math.max(0, Math.min(1, top))
  if (top < cfg.minTopScore) reasons.push(`top-score<${cfg.minTopScore}`)
  if (supporting < cfg.minSupporting) reasons.push(`supporting<${cfg.minSupporting}`)
  // A question with constraints (plot size, use) whose search matched none of them together.
  if (input.requirement && !input.allMatched && !rowRead) reasons.push('constraints-unmatched')
  // A table or calculation question needs a row read against its columns.
  if (input.questionClass && NUMERIC.has(input.questionClass) && !rowRead) reasons.push('no-row-for-figure')
  if (input.allMatched && rowRead) score = Math.min(1, score + 0.2)
  if (reasons.length) score = Math.min(score, 0.49)
  return { sufficient: reasons.length === 0, score: Math.round(score * 1000) / 1000, reasons }
}

export interface LoopOutcome<R> {
  decision: 'answer' | 'abstain'
  /** The retrieval to answer from, or the closest one to list when abstaining. */
  retrieval: R
  /** 0 or 1: never more. */
  extraRetrievals: number
  checks: SufficiencyResult[]
  /** Set when the check failed and the answer went ahead unchecked. */
  flagged?: string
}

/**
 * Check, widen or rewrite once, re-check, decide. `widen` returns null when
 * no wider search can be run. Exactly the retrievals passed in are used:
 * no model answer from memory is ever produced here.
 */
export async function sufficiencyLoop<R>(opts: {
  first: R
  check: (r: R) => SufficiencyResult
  widen: () => Promise<R | null>
}): Promise<LoopOutcome<R>> {
  const checks: SufficiencyResult[] = []
  const safe = (r: R): SufficiencyResult | null => {
    try {
      const c = opts.check(r)
      checks.push(c)
      return c
    } catch {
      return null
    }
  }
  const first = safe(opts.first)
  if (first === null) return { decision: 'answer', retrieval: opts.first, extraRetrievals: 0, checks, flagged: 'sufficiency-check-failed' }
  if (first.sufficient) return { decision: 'answer', retrieval: opts.first, extraRetrievals: 0, checks }
  let second: R | null = null
  try {
    second = await opts.widen()
  } catch {
    second = null
  }
  if (second === null) return { decision: 'abstain', retrieval: opts.first, extraRetrievals: 1, checks }
  const again = safe(second)
  if (again === null) return { decision: 'answer', retrieval: second, extraRetrievals: 1, checks, flagged: 'sufficiency-check-failed' }
  if (again.sufficient) return { decision: 'answer', retrieval: second, extraRetrievals: 1, checks }
  // Abstain, listing whichever search came closer.
  const closer = again.score >= first.score ? second : opts.first
  return { decision: 'abstain', retrieval: closer, extraRetrievals: 1, checks }
}

function statusOf(p: SufficiencyPassage, hindi: boolean): string {
  if (p.superseded) return hindi ? 'अधिक्रमित (superseded)' : 'superseded'
  if (/(?<![a-z])draft|प्रारूप/i.test(p.fileName) || p.docStatus === 'draft') return hindi ? 'प्रारूप (draft, not in force)' : 'draft, not in force'
  if (p.docStatus) return p.docStatus
  return hindi ? 'स्थिति ज्ञात नहीं' : 'status not known'
}

/** The closest sources, one per document, best score first: document, page or clause, status. */
export function closestSources(passages: SufficiencyPassage[], max = 3): SufficiencyPassage[] {
  const seen = new Set<string>()
  const out: SufficiencyPassage[] = []
  for (const p of [...passages].sort((a, b) => b.score - a.score)) {
    if (seen.has(p.fileName)) continue
    seen.add(p.fileName)
    out.push(p)
    if (out.length >= max) break
  }
  return out
}

/**
 * The informed abstention (plan ST5.04.02, S5.06 shape 4): what was
 * searched, that the documents do not settle it, and the closest sources by
 * document, page and status. No figure, no answer from general knowledge.
 */
export function informedAbstention(opts: { question: string; searched: string; passages: SufficiencyPassage[]; where?: string }): string {
  const hindi = /\p{Script=Devanagari}/u.test(opts.question)
  const near = closestSources(opts.passages)
  const line = (p: SufficiencyPassage) => {
    const at = p.page ? (hindi ? `पृष्ठ ${p.page}` : `page ${p.page}`) : p.section ? (hindi ? `खंड ${p.section}` : `clause ${p.section}`) : (hindi ? 'पृष्ठ ज्ञात नहीं' : 'page not known')
    return `- ${p.fileName}${p.year ? ` (${p.year})` : ''}, ${at}, ${statusOf(p, hindi)}`
  }
  const where = opts.where ?? (hindi ? 'फर्म की लाइब्रेरी' : "the firm's library")
  if (hindi) {
    return [
      `${where} के दस्तावेज़ इस प्रश्न का उत्तर पक्के तौर पर नहीं देते, इसलिए मैं कोई आँकड़ा नहीं दे रहा।`,
      `खोजा गया: "${opts.searched.slice(0, 200)}"।`,
      near.length ? `सबसे नज़दीकी स्रोत:\n${near.map(line).join('\n')}` : 'कोई नज़दीकी स्रोत नहीं मिला।',
      'मैं बायलॉज़ के सवालों का जवाब सामान्य जानकारी से नहीं देता।',
    ].join('\n\n')
  }
  return [
    `The documents in ${where} do not settle this question, so I am not giving a figure.`,
    `Searched for: "${opts.searched.slice(0, 200)}".`,
    near.length ? `Closest sources:\n${near.map(line).join('\n')}` : 'No close source was found.',
    'I do not answer bylaw questions from general knowledge: a general figure reads like the rule but is not one.',
  ].join('\n\n')
}
