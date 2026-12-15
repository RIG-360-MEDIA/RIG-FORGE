/**
 * Rescore eval rows offline and compare two runs item by item (RC7).
 *
 *   npx tsx scripts/eval-compare.ts --data <items dir> --a <rows.jsonl> [--b <rows.jsonl>]
 *       [--judge <verdicts.jsonl>] [--out <report.md>] [--scorer v1|v2]
 *
 * --scorer v2 (or EVAL_SCORER=v2; default v1, unchanged): lib/eval/scorer-v2.ts,
 * the fixes for scorer defects S1-S10 (plan ST0.03.02, eval/METRICS.md). The
 * judge file may then carry v2 verdict classes and `stated_value`; v1 files
 * (correct / wrong / abstained) are read too. A partial answer is its own
 * outcome and counts +0.5 in the score.
 *
 * Rescoring uses the current scorers on the answer text each row kept, so a
 * scorer fix never needs the answers written again. Text answers take their
 * verdict from the judge file ({"id","run":"a"|"b","verdict":"correct"|"wrong"|"abstained"}),
 * else stay unscored. With --b: the outcome of every item in both runs, by
 * category and overall, and McNemar's exact test on correct / not correct
 * over the items scored in both (Dietterich 1998, paired classifiers).
 */
import fs from 'node:fs'
import path from 'node:path'
import { goldFigure, isAbstention, isClarification, scoreNumeric, type GoldNumber, type GoldUnit } from '../lib/eval/scorers'
import { outcomeV2, type GoldItemV2, type JudgeInput } from '../lib/eval/scorer-v2'
import { METRICS_VERSION } from '../lib/eval/metrics-version'

const argv = process.argv.slice(2)
const opt = (name: string, dflt = '') => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

export interface Item {
  id: string
  type: string
  category?: string
  /** numbers: the figures a correct answer must state (scripts/eval/gold_numbers), when the worded value holds more than one. */
  expected?: { value?: string; unit?: string; numbers?: GoldNumber[] }
  expected_behaviour?: string
}
type Outcome = 'correct' | 'partial' | 'abstained' | 'wrong' | 'unscored' | 'error'
const scorer = opt('scorer', process.env.EVAL_SCORER ?? 'v1')
if (scorer !== 'v1' && scorer !== 'v2') throw new Error(`--scorer must be v1 or v2, not ${scorer}`)
type Row = Record<string, unknown> & { id: string; answer?: string }

const jl = <T>(f: string): T[] => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as T)

export function outcome(item: Item, row: Row, judged?: string): Outcome {
  if (row.error || typeof row.answer !== 'string') return 'error'
  const text = row.answer
  const behaviour = item.expected_behaviour ?? (item.type === 'abstain' ? 'abstain' : item.type === 'clarify' ? 'clarify' : 'answer')
  const abstained = isAbstention(text) || !text.trim()
  if (behaviour === 'abstain') return abstained ? 'correct' : 'wrong'
  // An answer that sets out the cases and names the missing fact without a
  // closing question is a clarification too: the judge decides those.
  if (behaviour === 'clarify') return isClarification(text) ? 'correct' : abstained ? 'abstained' : judged === 'correct' || judged === 'wrong' || judged === 'abstained' ? judged : 'wrong'
  if (abstained) return 'abstained'
  if (item.type === 'numeric' && item.expected?.value) {
    const v = scoreNumeric(text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as GoldUnit, numbers: item.expected.numbers }).verdict
    if (v === 'correct') return 'correct'
    if (v !== 'missing') return 'wrong'
    // No gold figure in an answer that did not abstain in so many words
    // (red team 9 Dec: these left the denominator): the judge's verdict
    // (a figure in words, an abstention in other words); without one, wrong.
    if (goldFigure(item.expected.value) !== null || !!item.expected.numbers?.length) return judged === 'correct' || judged === 'abstained' || judged === 'wrong' ? judged : 'wrong'
  }
  return judged === 'correct' || judged === 'wrong' || judged === 'abstained' ? judged : 'unscored'
}

/** Two-sided exact McNemar p-value from the discordant counts. */
export function mcnemar(b: number, c: number): number {
  const n = b + c
  if (n === 0) return 1
  let p = 0
  const k = Math.min(b, c)
  let term = Math.pow(0.5, n) // C(n,0) 0.5^n
  for (let i = 0; i <= k; i++) {
    p += term
    term = (term * (n - i)) / (i + 1)
  }
  return Math.min(1, 2 * p)
}

interface Frac { k: number; n: number }
export interface Targets {
  /** Numeric answers (not abstained) stating a figure no cited passage prints. Target <= 0.5%. */
  invented: Frac
  /** Version items correct. Target >= 90%. */
  version: Frac
  /** Abstain and clarify items handled right. Target >= 85%. */
  abstainClarify: Frac
  /** Answerable items abstained. Target <= 10%. */
  falseAbstain: Frac
  /** A written answer (no error, not empty). Target >= 98%. */
  written: Frac
  /** Per variant kind: its base (English) items correct vs the variants correct, over pairs in the run. */
  language: Record<string, { base: Frac; variant: Frac }>
}

const variantKind = (id: string) => (id.includes('--') ? id.slice(id.lastIndexOf('--') + 2) : null)

/** The diagnosis targets over one run (items without a row are left out). */
export function targetMetrics(items: Map<string, Item & { language?: string }>, rows: Map<string, Row>, outcomes: Map<string, string>): Targets {
  const f = (): Frac => ({ k: 0, n: 0 })
  const t: Targets = { invented: f(), version: f(), abstainClarify: f(), falseAbstain: f(), written: f(), language: {} }
  for (const [id, row] of rows) {
    const it = items.get(id)
    const o = outcomes.get(id)
    if (!it || !o) continue
    const written = !row.error && typeof row.answer === 'string' && !!row.answer.trim()
    t.written.n++
    if (written) t.written.k++
    const kind = variantKind(id)
    if (kind) {
      const base = id.slice(0, id.lastIndexOf('--'))
      const bo = outcomes.get(base)
      if (bo) {
        const slot = (t.language[kind] ??= { base: f(), variant: f() })
        slot.base.n++; slot.variant.n++
        if (bo === 'correct') slot.base.k++
        if (o === 'correct') slot.variant.k++
      }
      continue
    }
    const beh = it.expected_behaviour ?? (it.type === 'abstain' ? 'abstain' : it.type === 'clarify' ? 'clarify' : 'answer')
    if (it.category === 'version') { t.version.n++; if (o === 'correct') t.version.k++ }
    if (beh === 'abstain' || beh === 'clarify') { t.abstainClarify.n++; if (o === 'correct') t.abstainClarify.k++ }
    if (beh === 'answer') { t.falseAbstain.n++; if (o === 'abstained') t.falseAbstain.k++ }
    if (it.type === 'numeric' && written && o !== 'abstained') {
      t.invented.n++
      if (Array.isArray(row.figuresNotInCited) && row.figuresNotInCited.length) t.invented.k++
    }
  }
  return t
}

function loadItems(dir: string): Map<string, Item> {
  const out = new Map<string, Item>()
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) for (const it of jl<Item>(path.join(dir, f))) out.set(it.id, it)
  return out
}

function main() {
  const items = loadItems(opt('data'))
  const judge = new Map<string, JudgeInput>()
  if (opt('judge')) for (const j of jl<{ id: string; run?: string } & JudgeInput>(opt('judge'))) judge.set(`${j.run ?? 'a'}:${j.id}`, { verdict: j.verdict, ...('stated_value' in j ? { stated_value: j.stated_value } : {}) })
  const outcomeOf = (it: Item, r: Row, j?: JudgeInput): Outcome =>
    scorer === 'v2' ? outcomeV2(it as unknown as GoldItemV2, r, j).outcome : outcome(it, r, j?.verdict)
  const score = (file: string, run: string) => {
    const m = new Map<string, { outcome: Outcome; category: string }>()
    for (const r of jl<Row>(file)) {
      const it = items.get(r.id)
      // The first row of an id counts (an interrupted run resumed twice wrote some twice).
      if (it && !m.has(r.id)) {
        m.set(r.id, { outcome: outcomeOf(it, r, judge.get(`${run}:${r.id}`)), category: it.category ?? '-' })
        rowsOf.get(run)!.set(r.id, r)
      }
    }
    return m
  }
  const rowsOf = new Map<string, Map<string, Row>>([['a', new Map()], ['b', new Map()]])
  const A = score(opt('a'), 'a')
  const B = opt('b') ? score(opt('b'), 'b') : null
  const cats = ['all', ...new Set([...A.values()].map((x) => x.category))].sort()
  const line = (m: Map<string, { outcome: Outcome; category: string }>, cat: string, ids?: Set<string>) => {
    const rs = [...m].filter(([id, x]) => (cat === 'all' || x.category === cat) && (!ids || ids.has(id))).map(([, x]) => x.outcome)
    const c = (o: Outcome) => rs.filter((x) => x === o).length
    const scored = c('correct') + c('partial') + c('abstained') + c('wrong')
    return { n: rs.length, scored, correct: c('correct'), partial: c('partial'), abstained: c('abstained'), wrong: c('wrong'), unscored: c('unscored'), error: c('error'),
      score: scored ? (c('correct') + 0.5 * c('partial') - c('wrong')) / scored : null }
  }
  const md: string[] = scorer === 'v2' ? [`Scorer v2, metrics version ${METRICS_VERSION} (eval/METRICS.md).`, ''] : []
  const v2 = scorer === 'v2'
  const fmt = (s: ReturnType<typeof line>) => `${s.n} | ${s.correct} | ${v2 ? `${s.partial} | ` : ''}${s.abstained} | ${s.wrong} | ${s.unscored} | ${s.error} | ${s.score === null ? '-' : s.score.toFixed(3)}`
  if (!B) {
    md.push(`| Category | n | Correct | ${v2 ? 'Partial | ' : ''}Abstained | Wrong | Unscored | Error | Score |`, `|---|---|---|---|---|---|---|---|${v2 ? '---|' : ''}`)
    for (const cat of cats) md.push(`| ${cat} | ${fmt(line(A, cat))} |`)
  } else {
    const both = new Set([...A.keys()].filter((id) => B.has(id)))
    md.push(`Paired over ${both.size} items in both runs.`, '', '| Category | A: n / correct / abst / wrong / unsc / err / score | B: same | B better | A better | McNemar p |', '|---|---|---|---|---|---|')
    for (const cat of cats) {
      const ids = new Set([...both].filter((id) => cat === 'all' || A.get(id)!.category === cat))
      let bBetter = 0, aBetter = 0
      for (const id of ids) {
        const a = A.get(id)!.outcome === 'correct', b = B.get(id)!.outcome === 'correct'
        if (b && !a) bBetter++
        if (a && !b) aBetter++
      }
      md.push(`| ${cat} | ${fmt(line(A, cat, ids))} | ${fmt(line(B, cat, ids))} | ${bBetter} | ${aBetter} | ${mcnemar(bBetter, aBetter).toFixed(4)} |`)
    }
  }
  // The diagnosis targets, over the items both runs have (or all of A's).
  const pct = (x: { k: number; n: number }) => (x.n ? `${((100 * x.k) / x.n).toFixed(1)}% (${x.k}/${x.n})` : '-')
  const common = B ? new Set([...A.keys()].filter((id) => B.has(id))) : new Set(A.keys())
  const tOf = (run: string, m: Map<string, { outcome: Outcome }>) => {
    const rows = new Map([...rowsOf.get(run)!].filter(([id]) => common.has(id)))
    return targetMetrics(items, rows, new Map([...m].map(([id, x]) => [id, x.outcome])))
  }
  const runs: Array<[string, Targets]> = [['A', tOf('a', A)], ...(B ? [['B', tOf('b', B)] as [string, Targets]] : [])]
  md.push('', '| Target | Goal | ' + runs.map(([r]) => r).join(' | ') + ' |', '|---|---|' + runs.map(() => '---|').join(''))
  const row = (name: string, goal: string, get: (t: Targets) => { k: number; n: number }) => md.push(`| ${name} | ${goal} | ${runs.map(([, t]) => pct(get(t))).join(' | ')} |`)
  row('Invented figures (numeric answers)', '<= 0.5%', (t) => t.invented)
  row('Version items correct', '>= 90%', (t) => t.version)
  row('Abstain / clarify correct', '>= 85%', (t) => t.abstainClarify)
  row('False abstain (answerable)', '<= 10%', (t) => t.falseAbstain)
  row('Written answer', '>= 98%', (t) => t.written)
  const kinds = [...new Set(runs.flatMap(([, t]) => Object.keys(t.language)))].sort()
  for (const k of kinds) {
    md.push(`| Language ${k}: base vs variant correct | gap <= 5 pts | ${runs.map(([, t]) => {
      const x = t.language[k]
      return x ? `${pct(x.base)} vs ${pct(x.variant)}` : '-'
    }).join(' | ')} |`)
  }
  const text = md.join('\n')
  if (opt('out')) fs.writeFileSync(opt('out'), text + '\n')
  console.log(text)
}

if (process.argv[1] && /eval-compare\.ts$/.test(process.argv[1])) main()
