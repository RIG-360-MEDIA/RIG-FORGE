/**
 * Drift check (plan P2 ST2.04.02, AR2-07; M-OPS-05, TH-13(f)): recompute the
 * registry fields every point should carry and count the points that differ.
 * Pure: points and the expected fields in, a report out. The nightly script
 * scripts/registry-drift.ts reads the collection and the registry.
 *
 *   unstamped  a point with no docId (carries no registry fields at all)
 *   unknownDoc a point stamped for a document the registry does not list
 *   drifted    a point whose registry fields differ from the recomputed ones
 */

export interface DriftSample { pointId: string | number; docId: string | null; key: string; have: unknown; want: unknown }

export interface DriftReport {
  points: number
  unstamped: number
  unknownDoc: number
  drifted: number
  /** Drifted points per differing key. */
  byKey: Record<string, number>
  /** Up to 20 examples. */
  samples: DriftSample[]
}

/** Stable JSON: object keys sorted, undefined as null. */
export function canonical(v: unknown): string {
  if (v === undefined || v === null) return 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}

const MAX_SAMPLES = 20

export function driftOf(
  points: Array<{ id: string | number; payload: Record<string, unknown> }>,
  expected: Map<string, Record<string, unknown>>,
  keys: readonly string[],
  docOf: (payload: Record<string, unknown>) => string | null,
): DriftReport {
  const report: DriftReport = { points: 0, unstamped: 0, unknownDoc: 0, drifted: 0, byKey: {}, samples: [] }
  for (const p of points) {
    report.points++
    const docId = docOf(p.payload)
    if (!docId) {
      report.unstamped++
      if (report.samples.length < MAX_SAMPLES) report.samples.push({ pointId: p.id, docId: null, key: 'docId', have: null, want: '(a docId)' })
      continue
    }
    const want = expected.get(docId)
    if (!want) {
      report.unknownDoc++
      if (report.samples.length < MAX_SAMPLES) report.samples.push({ pointId: p.id, docId, key: 'docId', have: docId, want: '(not in the registry)' })
      continue
    }
    const differing = keys.filter((k) => canonical(p.payload[k]) !== canonical(want[k]))
    if (!differing.length) continue
    report.drifted++
    for (const k of differing) report.byKey[k] = (report.byKey[k] ?? 0) + 1
    if (report.samples.length < MAX_SAMPLES) report.samples.push({ pointId: p.id, docId, key: differing[0]!, have: p.payload[differing[0]!] ?? null, want: want[differing[0]!] ?? null })
  }
  return report
}

/** Non-zero when any point is unstamped, stamped for an unknown document, or drifted (alert, S7.02). */
export function exitCodeFor(r: DriftReport): number {
  return r.unstamped + r.unknownDoc + r.drifted > 0 ? 1 : 0
}
