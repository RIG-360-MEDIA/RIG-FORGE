/**
 * H-RET, the retrieval-only harness (plan file 05 section 6; 10 ST0.11.01;
 * CV-07): pure parts. The CLI is scripts/eval/h-ret.ts; the nightly runner
 * (scripts/ops/nightly-eval.ts) calls it once per split and reads the
 * HarnessResult JSON written here.
 *
 * Contract (scripts/ops/nightly/series.ts): metric values are percentages
 * (0-100); n + excluded = the manifest's item count; n > 0.
 * Exclusion: an item with no resolved evidence unit (an abstain item, or an
 * item the resolver has no row for) is excluded and listed with its reason.
 * A text-absent unit is NOT an exclusion: it is a miss (Q-06). A retrieval
 * that fails twice is scored as an empty result (a failure, Q-06) and counted
 * in `meta.errors`.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { meanCi, DEFAULT_RESAMPLES, DEFAULT_SEED } from './bootstrap'
import { contextPrecision, resolverRelevance } from './quality-metrics'
import { stageMetrics, type Candidate, type GoldUnit, type StageRow } from './retrieval-metrics'
import { wilson } from './stats'

export interface SplitManifest {
  split: string
  class: string
  /** JSONL file with one item per line, relative to the manifest. */
  file: string
  items: number
  sha256: string
  /** Optional resolved gold for this split, relative to the manifest. */
  resolved?: string
}

export class HoldoutRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HoldoutRefused'
  }
}

const HOLDOUT_NAME = /(^|[^A-Z])(HOLD|RES-\d|FRESH|MON-PROD)/i
const AGE_MAGIC = 'age-encryption.org/'

/** Same rule as the nightly runner: builder-side splits only (dev, val); holdout is a hard error. */
export function assertBuilderSplit(m: Pick<SplitManifest, 'split' | 'class' | 'file'>, opts: { allowNasVal?: boolean } = {}): void {
  const cls = String(m.class ?? '').toLowerCase()
  if (cls === 'holdout') throw new HoldoutRefused(`split ${m.split}: manifest class "holdout" is refused (holdout runs only in forge-holdout)`)
  if (HOLDOUT_NAME.test(m.split)) throw new HoldoutRefused(`split ${m.split}: holdout-named split refused`)
  if (/\.age$/i.test(m.file)) throw new HoldoutRefused(`split ${m.split}: encrypted file ${m.file} refused (no key on this host)`)
  if (cls !== 'dev' && cls !== 'val') throw new HoldoutRefused(`split ${m.split}: unknown manifest class "${m.class}" (only dev and val run here)`)
  if (/^NAS-VAL$/i.test(m.split) && !opts.allowNasVal) throw new HoldoutRefused('split NAS-VAL runs only at its guard gate')
}

export interface HretItem {
  id: string
  base_id?: string
  question: string
  language?: string
  expected_behaviour?: string
  type?: string
  case?: { state?: string; area?: 'central' | 'all-states' }
}

export interface LoadedSplit { manifest: SplitManifest; manifestPath: string; itemsPath: string; items: HretItem[] }

/** Reads a manifest and its items; checks class, encryption, checksum and count. */
export function loadSplit(manifestPath: string, opts: { allowNasVal?: boolean } = {}): LoadedSplit {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SplitManifest
  assertBuilderSplit(manifest, opts)
  const itemsPath = path.resolve(path.dirname(manifestPath), manifest.file)
  const raw = fs.readFileSync(itemsPath)
  if (raw.subarray(0, AGE_MAGIC.length).toString('utf8') === AGE_MAGIC) throw new HoldoutRefused(`split ${manifest.split}: ${manifest.file} is age-encrypted`)
  const sha = createHash('sha256').update(raw).digest('hex')
  if (manifest.sha256 && sha !== manifest.sha256) throw new Error(`split ${manifest.split}: sha256 ${sha} differs from manifest ${manifest.sha256}`)
  const items = raw.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    const it = JSON.parse(l) as HretItem
    if (!it.id || typeof it.question !== 'string') throw new Error(`split ${manifest.split}: line ${i + 1} has no id or question`)
    return it
  })
  if (items.length !== manifest.items) throw new Error(`split ${manifest.split}: ${items.length} items, manifest says ${manifest.items}`)
  return { manifest, manifestPath, itemsPath, items }
}

/** Resolved gold path: --resolved, else the manifest's `resolved`, else <manifest dir>/resolved/<collection>.jsonl. */
export function resolvedPathFor(loaded: LoadedSplit, collection: string, flag?: string): string {
  const dir = path.dirname(loaded.manifestPath)
  const p = flag ? path.resolve(flag) : loaded.manifest.resolved ? path.resolve(dir, loaded.manifest.resolved) : path.join(dir, 'resolved', `${collection}.jsonl`)
  if (!fs.existsSync(p)) throw new Error(`resolved gold not found at ${p} (run scripts/eval/resolve_gold.py for collection ${collection}, or pass --resolved)`)
  return p
}

export const baseIdOf = (it: { id: string; base_id?: string }) => it.base_id ?? it.id.split('--')[0]!

/** Search scope of an item, as eval-run.ts: one state, else the item's area (default all states). */
export function scopeOf(it: HretItem): { state: string } | { area: 'central' | 'all-states' } {
  const s = it.case?.state
  return s && !s.includes('/') ? { state: s } : { area: it.case?.area ?? 'all-states' }
}

export interface ItemOutcome {
  id: string
  base_id: string
  stages: Record<string, StageRow>
  /** Resolver-relevance context precision of the final context (M-CTX-02, resolver part). */
  contextPrecision: number
  /** Every evidence unit reached by the final context. */
  reached: boolean
  retrieved: string[]
  error?: string
}

/** Scores one item's stages against its resolved units. */
export function scoreItem(item: HretItem, units: GoldUnit[], retrieved: Candidate[], finalContext: Candidate[], error?: string): ItemOutcome {
  const goldFiles = [...new Set(units.map((u) => u.file).filter((f): f is string => !!f))]
  const stages = stageMetrics(units, goldFiles, { retrieved, 'final-context': finalContext })
  return {
    id: item.id, base_id: baseIdOf(item), stages,
    contextPrecision: contextPrecision(resolverRelevance(units, finalContext)),
    reached: (stages['final-context']?.contextRecall ?? 0) === 1,
    retrieved: retrieved.map((c) => c.id),
    ...(error ? { error } : {}),
  }
}

export interface MetricValue { value: number; low?: number; high?: number }
export interface HarnessResult {
  collection: string
  n: number
  excluded: Array<{ id: string; reason: string }>
  metrics: Record<string, MetricValue>
  items: Array<{ id: string; reached: boolean; retrieved: string[] }>
  meta: Record<string, unknown>
}

const round = (x: number) => Math.round(x * 1e4) / 1e4

/**
 * The HarnessResult of a split: item means as percentages with BCa CIs
 * clustered by base item; the empty-result rate with its Wilson interval.
 * R@k is reported only for k <= depth.
 */
export function harnessResult(collection: string, outcomes: ItemOutcome[], excluded: Array<{ id: string; reason: string }>,
  opts: { depth: number; seed?: number; resamples?: number; meta?: Record<string, unknown> }): HarnessResult {
  if (!outcomes.length) throw new Error('H-RET: 0 evaluable items; a run with nothing scored is a failure')
  const boot = { cluster: (o: ItemOutcome) => o.base_id, seed: opts.seed ?? DEFAULT_SEED, resamples: opts.resamples ?? DEFAULT_RESAMPLES }
  const metrics: Record<string, MetricValue> = {}
  const add = (id: string, value: (o: ItemOutcome) => number) => {
    const ci = meanCi(outcomes, value, boot)
    metrics[id] = { value: round(ci.estimate * 100), low: round(ci.low * 100), high: round(ci.high * 100) }
  }
  const at = (o: ItemOutcome, stage: string) => o.stages[stage]!
  add('M-CTX-01', (o) => at(o, 'final-context').contextRecall ?? 0)
  add('M-CTX-02', (o) => o.contextPrecision)
  for (const k of [1, 5, 10, 20, 50, 100]) if (k <= opts.depth) add(`M-RET-01@${k}`, (o) => at(o, 'retrieved').recall[String(k)] ?? 0)
  add('M-RET-02', (o) => at(o, 'retrieved').ndcg10)
  add('M-RET-03', (o) => at(o, 'retrieved').mrr100)
  const empty = wilson(outcomes.filter((o) => at(o, 'retrieved').empty).length, outcomes.length)
  metrics['M-RET-07'] = { value: round(empty.p * 100), low: round(empty.low * 100), high: round(empty.high * 100) }
  return {
    collection, n: outcomes.length, excluded, metrics,
    items: outcomes.map((o) => ({ id: o.id, reached: o.reached, retrieved: o.retrieved })),
    meta: { ...(opts.meta ?? {}), depth: opts.depth, seed: boot.seed, resamples: boot.resamples, errors: outcomes.filter((o) => o.error).length, clusters: new Set(outcomes.map((o) => o.base_id)).size },
  }
}

/** One per-item row for the gate-report generator (no question text). */
export function gateRow(item: HretItem, o: ItemOutcome): Record<string, unknown> {
  const s = o.stages['final-context']!
  return {
    id: o.id, base_id: o.base_id, language: item.language ?? null, state: item.case?.state ?? null, behaviour: item.expected_behaviour ?? null,
    context_recall: s.contextRecall ?? 0, reached: o.reached, context_precision: o.contextPrecision,
    recall_at_10: o.stages.retrieved?.recall['10'] ?? null, ndcg10: o.stages.retrieved?.ndcg10 ?? 0, mrr100: o.stages.retrieved?.mrr100 ?? 0,
    empty: o.stages.retrieved?.empty ?? true, ...(o.error ? { error: o.error } : {}),
  }
}
