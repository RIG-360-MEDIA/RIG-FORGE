/**
 * Passage-level retrieval metrics on resolved gold (plan ST0.04.03; plan file
 * 05 section 3.1; eval/METRICS.md). Gold units come from
 * scripts/eval/resolve_gold.py: one row per evidence unit with the point ids of
 * G(e, C) and their copy clusters.
 *
 * Rules: a unit is hit when any point of G(e, C) is in the top k; a
 * text-absent unit (G empty) is a miss and stays in every denominator (Q-06);
 * nDCG credits one gain per text-hash cluster, so a copy of a gold passage is
 * not counted twice. Per-item values; the caller averages over items.
 */

export type UnitClass = 'intact' | 'split' | 'copy' | 'text-absent'
export interface GoldUnit {
  item_id: string
  unit: number
  class: UnitClass
  point_ids: string[]
  /** point id -> cluster id (text hash); a point missing here is its own cluster. */
  clusters?: Record<string, string>
  file?: string | null
  page?: number | null
}
/** One retrieved passage at a stage, in rank order. */
export interface Candidate { id: string; file?: string | null; page?: number | null; hash?: string | null }

export const RECALL_KS = [1, 5, 10, 20, 50, 100] as const
export const STAGES = ['raw-dense', 'raw-sparse', 'fused', 'post-scope', 'post-rerank', 'retrieved', 'final-context'] as const

const unitHit = (u: GoldUnit, top: Candidate[]) => u.point_ids.length > 0 && top.some((c) => u.point_ids.includes(c.id))

/** M-RET-01: share of the item's evidence units with a gold point in the top k. */
export function evidenceRecallAtK(units: GoldUnit[], ranked: Candidate[], k: number): number {
  if (!units.length) return 0
  const top = ranked.slice(0, k)
  return units.filter((u) => unitHit(u, top)).length / units.length
}

/** M-RET-01 (all-evidence): 1 when every unit of the item has a gold point in the top k. */
export function allEvidenceRecallAtK(units: GoldUnit[], ranked: Candidate[], k: number): 0 | 1 {
  const top = ranked.slice(0, k)
  return units.length > 0 && units.every((u) => unitHit(u, top)) ? 1 : 0
}

/** M-RET-03: 1 / rank of the first gold point in the top k (100 by default); 0 when absent. */
export function mrrAtK(units: GoldUnit[], ranked: Candidate[], k = 100): number {
  const gold = new Set(units.flatMap((u) => u.point_ids))
  const i = ranked.slice(0, k).findIndex((c) => gold.has(c.id))
  return i < 0 ? 0 : 1 / (i + 1)
}

const samePlace = (c: Candidate, units: GoldUnit[]) =>
  !!c.file && c.page != null && units.some((u) => u.file != null && u.page != null && u.file.toLowerCase() === c.file!.toLowerCase() && u.page === c.page)

/**
 * M-RET-02: graded nDCG@k. rel 2 = a gold point; rel 1 = same file and page as
 * a gold unit, not gold; gain (2^rel - 1) / log2(rank + 1); one gain per
 * cluster. IDCG: every gold cluster at rel 2, then the rel-1 passages seen in
 * this list. 0 when the item has no gold point (text-absent).
 */
export function ndcgAtK(units: GoldUnit[], ranked: Candidate[], k = 10): number {
  const clusterOf = new Map<string, string>()
  for (const u of units) for (const id of u.point_ids) clusterOf.set(id, u.clusters?.[id] ?? `p:${id}`)
  const goldClusters = new Set(clusterOf.values())
  if (!goldClusters.size) return 0
  const credited = new Set<string>()
  const rel1Seen = new Set<string>()
  let dcg = 0
  ranked.slice(0, k).forEach((c, i) => {
    const gold = clusterOf.get(c.id)
    const cluster = gold ?? (c.hash ? `h:${c.hash}` : `p:${c.id}`)
    if (credited.has(cluster)) return
    const rel = gold ? 2 : samePlace(c, units) ? 1 : 0
    if (!rel) return
    credited.add(cluster)
    if (rel === 1) rel1Seen.add(cluster)
    dcg += (2 ** rel - 1) / Math.log2(i + 2)
  })
  const ideal = [...Array(goldClusters.size).fill(2), ...Array(rel1Seen.size).fill(1)].slice(0, k)
  const idcg = ideal.reduce((s, rel, i) => s + (2 ** rel - 1) / Math.log2(i + 2), 0)
  return idcg ? dcg / idcg : 0
}

/** M-RET-04: 1 when a gold file is among the top k passages' files. */
export function documentRecallAtK(goldFiles: string[], ranked: Candidate[], k: number): 0 | 1 {
  const want = new Set(goldFiles.map((f) => f.toLowerCase()))
  return ranked.slice(0, k).some((c) => !!c.file && want.has(c.file.toLowerCase())) ? 1 : 0
}

/** M-RET-05: share of the top k whose text hash appeared higher. */
export function duplicateShareAtK(ranked: Candidate[], k = 10): number {
  const top = ranked.slice(0, k)
  if (!top.length) return 0
  const seen = new Set<string>()
  let dup = 0
  for (const c of top) {
    if (c.hash && seen.has(c.hash)) dup++
    if (c.hash) seen.add(c.hash)
  }
  return dup / top.length
}

/** M-RET-07: no passage after the stage. */
export function isEmptyResult(ranked: Candidate[]): boolean {
  return ranked.length === 0
}

/** M-CTX-01: evidence recall over every passage in the prompt. */
export function contextRecall(units: GoldUnit[], finalContext: Candidate[]): number {
  return evidenceRecallAtK(units, finalContext, finalContext.length)
}

export interface StageRow {
  depth: number
  recall: Record<string, number>
  allRecall: Record<string, number>
  ndcg10: number
  mrr100: number
  docRecall10: number
  duplicateShare10: number
  empty: boolean
  contextRecall?: number
}

/** All passage-level metrics of one item at every stage given (I-03 row part). */
export function stageMetrics(units: GoldUnit[], goldFiles: string[], stages: Partial<Record<string, Candidate[]>>): Record<string, StageRow> {
  const out: Record<string, StageRow> = {}
  for (const [stage, ranked] of Object.entries(stages)) {
    if (!ranked) continue
    const recall: Record<string, number> = {}
    const allRecall: Record<string, number> = {}
    for (const k of RECALL_KS) {
      recall[String(k)] = evidenceRecallAtK(units, ranked, k)
      allRecall[String(k)] = allEvidenceRecallAtK(units, ranked, k)
    }
    out[stage] = {
      depth: ranked.length, recall, allRecall, ndcg10: ndcgAtK(units, ranked, 10), mrr100: mrrAtK(units, ranked, 100),
      docRecall10: documentRecallAtK(goldFiles, ranked, 10), duplicateShare10: duplicateShareAtK(ranked, 10), empty: isEmptyResult(ranked),
      ...(stage === 'final-context' ? { contextRecall: contextRecall(units, ranked) } : {}),
    }
  }
  return out
}

/** Text hash of a passage for M-RET-05 (NFKC, lower case, ASCII and Devanagari digits, letters/digits/marks only). */
export function passageHash(text: string): string | null {
  const n = text.normalize('NFKC').toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(new RegExp('[^\\p{L}\\p{N}\\p{M}]', 'gu'), '')
  if (n.length < 100) return null
  let h = 0x811c9dc5
  for (let i = 0; i < n.length; i++) h = Math.imul(h ^ n.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16)
}
