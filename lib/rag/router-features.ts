/**
 * Features and the linear model of the chat router (gap B11), shared by the
 * training script (scripts/train-router.ts) and the runtime (lib/rag/router.ts).
 *
 * Char n-gram TF-IDF (2 to 4 characters inside each word, padded with
 * spaces, as scikit-learn's "char_wb"), plus whole words and word pairs,
 * over a normalised text: NFC, lower case, every number read as "0" (so
 * "200 sq m" and "1500 sq m" look the same). Char n-grams carry romanised
 * Hindi spelling variants ("kitna", "kitni") and Devanagari without a
 * tokenizer. Sublinear tf, smoothed idf, L2-normalised, as TfidfVectorizer.
 *
 * The model is multinomial logistic regression (a linear model with
 * probabilities, so the router can tell a confident call from a guess).
 */

export const ROUTER_CLASSES = ['chat', 'bylaws', 'nas_docs', 'file', 'out_of_scope'] as const
export type RouterClass = (typeof ROUTER_CLASSES)[number]

export interface RouterModel {
  version: number
  classes: RouterClass[]
  /** Feature strings; position = column. */
  vocab: string[]
  idf: number[]
  /** weights[class][feature]. */
  weights: number[][]
  bias: number[]
  /** Below this margin (top probability minus the second) the keyword rule decides. */
  threshold: number
  /** Held-out and cross-validated numbers from training, for the record. */
  metrics?: Record<string, unknown>
}

const NUMBER = /[\d०-९]+(?:[.,][\d०-९]+)*/gu

export function normaliseForRouter(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(NUMBER, '0').replace(/\s+/g, ' ').trim()
}

function wordsOf(text: string): string[] {
  return normaliseForRouter(text)
    .split(/[^\p{L}\p{M}\p{N}.&']+/u)
    .map((w) => w.replace(/^[.']+|[.']+$/g, ''))
    .filter(Boolean)
}

/** Raw term counts of a text. */
export function termCounts(text: string): Map<string, number> {
  const out = new Map<string, number>()
  const add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1)
  const ws = wordsOf(text)
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!
    add(`w:${w}`)
    if (i + 1 < ws.length) add(`b:${w} ${ws[i + 1]}`)
    const chars = Array.from(` ${w} `)
    for (let n = 2; n <= 4; n++) {
      for (let j = 0; j + n <= chars.length; j++) add(`c:${chars.slice(j, j + n).join('')}`)
    }
  }
  return out
}

/** Sparse TF-IDF vector: [column, value] pairs, L2-normalised. Unknown terms are dropped. */
export function vectorise(text: string, index: Map<string, number>, idf: number[]): Array<[number, number]> {
  const v: Array<[number, number]> = []
  for (const [term, count] of termCounts(text)) {
    const col = index.get(term)
    if (col === undefined) continue
    v.push([col, (1 + Math.log(count)) * idf[col]!])
  }
  const norm = Math.sqrt(v.reduce((s, [, x]) => s + x * x, 0))
  return norm > 0 ? v.map(([c, x]) => [c, x / norm]) : v
}

export function softmax(scores: number[]): number[] {
  const m = Math.max(...scores)
  const e = scores.map((s) => Math.exp(s - m))
  const z = e.reduce((a, b) => a + b, 0)
  return e.map((x) => x / z)
}

export function scoresOf(x: Array<[number, number]>, weights: number[][], bias: number[]): number[] {
  return weights.map((w, k) => x.reduce((s, [c, v]) => s + w[c]! * v, bias[k]!))
}

export interface RouterPrediction {
  label: RouterClass
  /** Probability of the top class. */
  confidence: number
  /** Top probability minus the second. */
  margin: number
  probabilities: Record<RouterClass, number>
}

export function predictWith(model: RouterModel, index: Map<string, number>, text: string): RouterPrediction {
  const p = softmax(scoresOf(vectorise(text, index, model.idf), model.weights, model.bias))
  const order = p.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0])
  const probabilities = Object.fromEntries(model.classes.map((c, i) => [c, p[i]!])) as Record<RouterClass, number>
  return {
    label: model.classes[order[0]![1]]!,
    confidence: order[0]![0],
    margin: order[0]![0] - (order[1]?.[0] ?? 0),
    probabilities,
  }
}
