/** The pure part of scripts/citations/apply-page-payload.mts: what would be written, and whether a write is allowed. */
export const LIVE_COLLECTIONS = new Set(['trijya_bylaws_e5', 'bylaws_live', 'trijya_bylaws'])

export interface Row { path: string; chunkIndex: number; page: number | null; pageEnd: number | null; confidence: number; method: string }
export interface Op { path: string; page: number; pageEnd: number; chunkIndexes: number[] }

export function planOps(rows: Row[], minConfidence: number): Op[] {
  const groups = new Map<string, Op>()
  for (const r of rows) {
    if (r.page === null || r.pageEnd === null || r.confidence < minConfidence) continue
    const k = `${r.path}\u0000${r.page}\u0000${r.pageEnd}`
    const g = groups.get(k) ?? { path: r.path, page: r.page, pageEnd: r.pageEnd, chunkIndexes: [] }
    g.chunkIndexes.push(r.chunkIndex)
    groups.set(k, g)
  }
  return [...groups.values()]
}

/** null when a write may go ahead; otherwise why it may not. Pure, so it is tested without any network. */
export function writeRefusal(a: { write: boolean; collection: string; allowLive: boolean }, env: Record<string, string | undefined>): string | null {
  if (!a.write) return 'dry-run (no --write)'
  if (env.CONFIRM_PAGE_WRITE !== 'yes') return 'CONFIRM_PAGE_WRITE=yes is not set'
  if (LIVE_COLLECTIONS.has(a.collection) && !a.allowLive) return `"${a.collection}" is a live collection; --allow-live is required`
  if (!env.QDRANT_URL?.trim()) return 'QDRANT_URL is not set'
  return null
}
