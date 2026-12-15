/**
 * Versioned collection build (plan P2 S2.07, ST2.06.05; gap E8, F1, F3):
 * the candidate `bylaws__<embedder>__struct2__<yyyymmdd>` is built from the
 * projected points of a struct v2 ingest (every payload from
 * lib/registry/projection.ts), one point per distinct text (copy clusters,
 * collapseCopies, S2.05), payload indexes created before the first point.
 * The live alias moves to it only through scripts/ops/alias-swap.mjs.
 *
 * Pure: points in, the plan (kept points with collapsed payloads, report) out.
 * scripts/registry-build-collection.ts does the Qdrant reads and writes.
 */
import { collapseCopies, ProjectionInvariantError, type ProjectedPayload, type ProjectionDoc } from './projection'
import { REGISTRY_PAYLOAD_INDEXES } from './payload'

const CANDIDATE = /^[a-z][a-z0-9_]*__[a-z0-9]+__struct2__\d{8}$/

/** A candidate name is versioned; never an alias or a live collection name. */
export function checkCandidateName(name: string): void {
  if (!CANDIDATE.test(name)) throw new Error(`refusing: "${name}" is not a candidate name (<base>__<embedder>__struct2__<yyyymmdd>)`)
}

/** Payload indexes, created before any point is written (keyword search filters and the drift check). */
export const BUILD_PAYLOAD_INDEXES: Record<string, 'keyword' | 'bool' | 'integer'> = {
  ...REGISTRY_PAYLOAD_INDEXES,
  organizationId: 'keyword', server: 'keyword', path: 'keyword', chunkIndex: 'integer',
  workId: 'keyword', instrumentKind: 'keyword', copyClusterId: 'keyword', docIds: 'keyword', states: 'keyword', adoptedBy: 'keyword', isModelCopy: 'bool',
  kind: 'keyword', tableId: 'keyword', parentId: 'keyword', lang: 'keyword', quality: 'keyword', textHash: 'keyword', page: 'integer',
}

export interface SourcePoint { id: string | number; payload: Record<string, unknown> }

export interface BuildReport {
  sourcePoints: number
  points: number
  collapsedAway: number
  documents: number
  pointsWithoutDocId: number
  docIdCoverage: number
  reviewPoints: number
  byKind: Record<string, number>
}

/** Which source points the candidate keeps, with their (collapsed) payloads. Throws on a point without docId (TH-13(a)). */
export function planBuild(points: SourcePoint[], docs: Map<string, ProjectionDoc>): { points: SourcePoint[]; report: BuildReport } {
  const missing = points.filter((p) => typeof p.payload.docId !== 'string' || !p.payload.docId)
  if (missing.length) throw new ProjectionInvariantError(`${missing.length} point(s) without docId (TH-13(a)); first id ${String(missing[0]!.id)}`)
  const key = (p: Record<string, unknown>) => `${String(p.server)}\u0000${String(p.path)}\u0000${String(p.chunkIndex)}`
  const idOf = new Map(points.map((p) => [key(p.payload), p.id]))
  const kept = collapseCopies(points.map((p) => p.payload as ProjectedPayload), docs)
  const out = kept.map((payload) => ({ id: idOf.get(key(payload))!, payload: payload as Record<string, unknown> }))
  const documents = new Set(out.flatMap((p) => (Array.isArray(p.payload.docIds) ? (p.payload.docIds as string[]) : [String(p.payload.docId)])))
  const byKind: Record<string, number> = {}
  for (const p of out) byKind[String(p.payload.kind)] = (byKind[String(p.payload.kind)] ?? 0) + 1
  return {
    points: out,
    report: {
      sourcePoints: points.length, points: out.length, collapsedAway: points.length - out.length, documents: documents.size,
      pointsWithoutDocId: 0, docIdCoverage: 1, reviewPoints: out.filter((p) => p.payload.quality === 'review').length, byKind,
    },
  }
}
