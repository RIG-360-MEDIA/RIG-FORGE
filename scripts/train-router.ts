/**
 * Train the chat router (gap B11): char n-gram TF-IDF + multinomial logistic
 * regression, in TypeScript, from eval/data/router/router-labelled.jsonl.
 *
 *   pnpm exec tsx scripts/train-router.ts            # train, report, write lib/rag/router-model.json
 *   pnpm exec tsx scripts/train-router.ts --dry-run  # report only
 *
 * Deterministic (seeded shuffle, full-batch gradient descent). Steps:
 * 1. Stratified 80/20 split. The 20% is held out from everything below.
 * 2. Margin threshold by 5-fold cross-validation on the 80%: below it the
 *    keyword rule (keywordSourceFor) decides; the threshold that gives the
 *    best route accuracy (bylaws / nas / normal chat) wins, ties to the higher.
 * 3. Model fit on the 80%, scored on the held-out 20% (model alone, keyword
 *    rule alone, and the two combined as at runtime).
 * 4. Final model fit on all the data, written with the threshold and the
 *    held-out numbers.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { keywordSourceFor } from '../lib/rag/answer'
import {
  predictWith, ROUTER_CLASSES, scoresOf, softmax, termCounts, vectorise, type RouterClass, type RouterModel,
} from '../lib/rag/router-features'

interface Example { text: string; label: RouterClass; lang?: string }

const ROOT = join(__dirname, '..')
const DATA = join(ROOT, 'eval/data/router/router-labelled.jsonl')
const OUT = join(ROOT, 'lib/rag/router-model.json')
const SEED = 20261208
const MIN_DF = 2
const EPOCHS = Number(process.env.ROUTER_EPOCHS ?? 400)
const LR = 4
const L2 = Number(process.env.ROUTER_L2 ?? 1e-4)
const MOMENTUM = 0.9

function load(): Example[] {
  const rows = readFileSync(DATA, 'utf8').split('\n').filter((l) => l.trim())
  return rows.map((l, i) => {
    const r = JSON.parse(l) as Example
    if (typeof r.text !== 'string' || !r.text.trim()) throw new Error(`line ${i + 1}: no text`)
    if (!ROUTER_CLASSES.includes(r.label)) throw new Error(`line ${i + 1}: unknown label ${r.label}`)
    return r
  })
}

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(xs: T[], seed: number): T[] {
  const r = rng(seed)
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Stratified: every class split in the same proportion. */
function stratifiedFolds(xs: Example[], k: number, seed: number): Example[][] {
  const folds: Example[][] = Array.from({ length: k }, () => [])
  for (const c of ROUTER_CLASSES) {
    shuffle(xs.filter((x) => x.label === c), seed).forEach((x, i) => folds[i % k]!.push(x))
  }
  return folds
}

function fit(train: Example[], threshold: number): RouterModel {
  const df = new Map<string, number>()
  const counts = train.map((x) => termCounts(x.text))
  for (const c of counts) for (const t of c.keys()) df.set(t, (df.get(t) ?? 0) + 1)
  const vocab = [...df.entries()].filter(([, n]) => n >= MIN_DF).map(([t]) => t).sort()
  const index = new Map(vocab.map((t, i) => [t, i]))
  const n = train.length
  const idf = vocab.map((t) => Math.log((1 + n) / (1 + df.get(t)!)) + 1)
  const X = train.map((x) => vectorise(x.text, index, idf))
  const y = train.map((x) => ROUTER_CLASSES.indexOf(x.label))
  const K = ROUTER_CLASSES.length
  const F = vocab.length
  // Balanced class weights: a rare class counts as much as a common one.
  const perClass = ROUTER_CLASSES.map((_, k) => y.filter((v) => v === k).length)
  const cw = perClass.map((m) => (m ? n / (K * m) : 0))
  const W = Array.from({ length: K }, () => new Float64Array(F))
  const b = new Float64Array(K)
  const vW = Array.from({ length: K }, () => new Float64Array(F))
  const vb = new Float64Array(K)
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    const gW = Array.from({ length: K }, () => new Float64Array(F))
    const gb = new Float64Array(K)
    for (let i = 0; i < n; i++) {
      const p = softmax(scoresOf(X[i]!, W as unknown as number[][], b as unknown as number[]))
      const w = cw[y[i]!]! / n
      for (let k = 0; k < K; k++) {
        const g = (p[k]! - (k === y[i] ? 1 : 0)) * w
        gb[k] += g
        for (const [c, v] of X[i]!) gW[k]![c] += g * v
      }
    }
    for (let k = 0; k < K; k++) {
      for (let f = 0; f < F; f++) {
        vW[k]![f] = MOMENTUM * vW[k]![f]! - LR * (gW[k]![f]! + L2 * W[k]![f]!)
        W[k]![f] += vW[k]![f]!
      }
      vb[k] = MOMENTUM * vb[k]! - LR * gb[k]!
      b[k] += vb[k]!
    }
  }
  const round = (v: number) => Math.round(v * 10000) / 10000
  return {
    version: 1,
    classes: [...ROUTER_CLASSES],
    vocab,
    idf: idf.map(round),
    weights: W.map((row) => Array.from(row, round)),
    bias: Array.from(b, round),
    threshold,
  }
}

const routeOf = (label: RouterClass) => (label === 'bylaws' ? 'bylaws' : label === 'nas_docs' ? 'nas' : null)
const BOTH = { bylaws: true, nas: true }

interface Scored { gold: RouterClass; pred: RouterClass; margin: number; keyword: 'bylaws' | 'nas' | null; lang?: string }

function score(model: RouterModel, xs: Example[]): Scored[] {
  const index = new Map(model.vocab.map((t, i) => [t, i]))
  return xs.map((x) => {
    const p = predictWith(model, index, x.text)
    return { gold: x.label, pred: p.label, margin: p.margin, keyword: keywordSourceFor(x.text, BOTH), lang: x.lang }
  })
}

const combined = (s: Scored, t: number) => (s.margin >= t ? routeOf(s.pred) : s.keyword)

function report(name: string, rows: Scored[], t: number): Record<string, number> {
  const acc = (f: (s: Scored) => boolean, rs = rows) => (rs.length ? rs.filter(f).length / rs.length : NaN)
  const out: Record<string, number> = {
    items: rows.length,
    classAccuracy: acc((s) => s.pred === s.gold),
    routeAccuracyModel: acc((s) => routeOf(s.pred) === routeOf(s.gold)),
    routeAccuracyKeyword: acc((s) => s.keyword === routeOf(s.gold)),
    routeAccuracyCombined: acc((s) => combined(s, t) === routeOf(s.gold)),
    fallbackShare: acc((s) => s.margin < t),
  }
  for (const lang of ['en', 'hi', 'hinglish']) {
    const rs = rows.filter((s) => s.lang === lang)
    if (rs.length) out[`routeAccuracyCombined_${lang}`] = acc((s) => combined(s, t) === routeOf(s.gold), rs)
  }
  console.log(`\n## ${name}`)
  for (const [k, v] of Object.entries(out)) console.log(`${k.padEnd(34)} ${Number.isInteger(v) ? v : (v * 100).toFixed(1) + '%'}`)
  return out
}

function main(): void {
  const dry = process.argv.includes('--dry-run')
  const all = load()
  const [heldOut, ...rest] = stratifiedFolds(all, 5, SEED)
  const train = rest.flat()
  console.log(`examples ${all.length}: train ${train.length}, held out ${heldOut!.length}`)

  // 2. Threshold by 5-fold CV on the training 80%.
  const cvRows: Scored[] = []
  const folds = stratifiedFolds(train, 5, SEED + 1)
  folds.forEach((fold, i) => {
    const m = fit(folds.filter((_, j) => j !== i).flat(), 0)
    cvRows.push(...score(m, fold))
  })
  let best = { t: 0, acc: -1 }
  for (let t = 0; t <= 0.9001; t += 0.05) {
    const acc = cvRows.filter((s) => combined(s, t) === routeOf(s.gold)).length / cvRows.length
    if (acc >= best.acc) best = { t: Math.round(t * 100) / 100, acc }
  }
  console.log(`threshold by CV: ${best.t} (CV route accuracy ${(best.acc * 100).toFixed(1)}%)`)
  const cv = report('5-fold CV on the training 80%', cvRows, best.t)

  // 3. Held-out 20%.
  const heldModel = fit(train, best.t)
  const held = report('held-out 20%', score(heldModel, heldOut!), best.t)
  const misses = score(heldModel, heldOut!).map((s, i) => ({ s, x: heldOut![i]! })).filter(({ s }) => combined(s, best.t) !== routeOf(s.gold))
  for (const { s, x } of misses) console.log(`  miss: "${x.text}" gold=${s.gold} model=${s.pred} (${s.margin.toFixed(2)}) keyword=${s.keyword}`)

  // 4. Final model on everything.
  const final = fit(all, best.t)
  final.metrics = { trainedOn: all.length, heldOut: held, crossValidated: cv, threshold: best.t, data: 'eval/data/router/router-labelled.jsonl' }
  console.log(`\nfinal model: ${final.vocab.length} features`)
  if (!dry) {
    writeFileSync(OUT, JSON.stringify(final) + '\n')
    console.log(`wrote ${OUT}`)
  }
}

main()
