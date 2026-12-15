/**
 * Resolved gold (scripts/eval/resolve_gold.py output) joined to what the
 * harness sees: passages carry path + chunk index, not Qdrant point ids, so
 * units are keyed `<path or file name, lower case>#<chunkIndex>` (the
 * resolver writes `point_keys` next to `point_ids`).
 */
import fs from 'node:fs'
import type { Candidate, GoldUnit, UnitClass } from './retrieval-metrics'
import { passageHash } from './retrieval-metrics'

export interface ResolvedRow {
  item_id: string
  unit: number
  class: UnitClass
  point_ids: string[]
  point_keys?: string[]
  clusters?: Record<string, string>
  file?: string | null
  page?: number | null
}

/** Units per item, with ids and clusters re-keyed to passage keys. Text-absent units are kept. */
export function unitsByItem(rows: ResolvedRow[]): Map<string, GoldUnit[]> {
  const out = new Map<string, GoldUnit[]>()
  for (const r of rows) {
    const keys = r.point_keys ?? []
    if (keys.length !== r.point_ids.length) throw new Error(`resolved row ${r.item_id}#${r.unit}: point_keys do not match point_ids (re-run resolve_gold.py)`)
    const clusters: Record<string, string> = {}
    r.point_ids.forEach((id, i) => { clusters[keys[i]!] = r.clusters?.[id] ?? `p:${keys[i]}` })
    const unit: GoldUnit = { item_id: r.item_id, unit: r.unit, class: r.class, point_ids: keys, clusters, file: r.file ?? null, page: r.page ?? null }
    out.set(r.item_id, [...(out.get(r.item_id) ?? []), unit])
  }
  return out
}

export function readResolved(file: string): Map<string, GoldUnit[]> {
  const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as ResolvedRow)
  return unitsByItem(rows)
}

/** A retrieved passage as a metric candidate. */
export function candidateOf(p: { path?: string | null; fileName?: string | null; chunkIndex: number; page?: number | null; text?: string | null }): Candidate {
  const where = (p.path || p.fileName || '').trim().toLowerCase()
  return { id: `${where}#${p.chunkIndex}`, file: p.fileName ?? null, page: p.page ?? null, hash: p.text ? passageHash(p.text) : null }
}
