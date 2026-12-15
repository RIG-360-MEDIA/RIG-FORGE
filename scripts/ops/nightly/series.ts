/**
 * Nightly series rows and the harness result contract (plan ST0.11.01,
 * ST7.01.01 SUB e, ST7.01.01 FAILURE).
 *
 * The harness (H-RET, retrieval only, no LLM) is called once per split and
 * writes one JSON file in this shape:
 *
 *   { "collection": "trijya_bylaws_e5", "n": 1053,
 *     "excluded": [{ "id": "...", "reason": "..." }],
 *     "metrics": { "M-CTX-01": { "value": 71.2, "low": 68.4, "high": 73.9 }, ... },
 *     "items": [{ "id": "...", "reached": true, "retrieved": ["docId", ...] }] }
 *
 * Metric values are percentages (0-100) so "points" mean percentage points.
 * A run whose evaluated + excluded count differs from the manifest size is
 * FAILED: no partial metric row is ever written.
 */

export interface MetricValue {
  value: number
  low?: number
  high?: number
}

export interface HarnessResult {
  collection: string
  n: number
  excluded?: Array<{ id: string; reason: string }>
  metrics: Record<string, MetricValue>
  items?: Array<{ id: string; reached?: boolean; retrieved?: string[] }>
}

export type RowStatus = 'OK' | 'FAILED' | 'SKIPPED'

export interface SeriesRow {
  date: string
  split: string
  status: RowStatus
  collection: string
  codeSha: string
  codeTreeHash: string
  configHash: string
  metric: string
  value: number | null
  low: number | null
  high: number | null
  n: number
  excluded: number
  reason: string
}

export const SERIES_HEADER = ['date', 'split', 'status', 'collection', 'codeSha', 'codeTreeHash', 'configHash', 'metric', 'value', 'low', 'high', 'n', 'excluded', 'reason'] as const

export interface RunContext {
  date: string
  split: string
  codeSha: string
  codeTreeHash: string
  configHash: string
}

export function failedRow(ctx: RunContext, reason: string, status: RowStatus = 'FAILED'): SeriesRow {
  return { ...ctx, status, collection: '', metric: '', value: null, low: null, high: null, n: 0, excluded: 0, reason }
}

/** Validates a harness result against the manifest size; returns its rows or one FAILED row. */
export function rowsForResult(ctx: RunContext, expectedItems: number, r: HarnessResult | null): SeriesRow[] {
  if (!r || typeof r !== 'object') return [failedRow(ctx, 'harness wrote no result')]
  const excluded = Array.isArray(r.excluded) ? r.excluded.length : 0
  if (!Number.isInteger(r.n) || r.n <= 0) return [failedRow(ctx, `0 evaluable items (n=${r.n}); a run with nothing scored is a failure, never 100%`)]
  if (r.n + excluded !== expectedItems) return [failedRow(ctx, `items scored ${r.n} + excluded ${excluded} != manifest ${expectedItems}`)]
  const metrics = Object.entries(r.metrics ?? {})
  if (!metrics.length) return [failedRow(ctx, 'harness result has no metrics')]
  for (const [id, m] of metrics) {
    if (!Number.isFinite(m?.value) || m.value < 0 || m.value > 100) return [failedRow(ctx, `metric ${id} is not a percentage: ${m?.value}`)]
  }
  return metrics.map(([metric, m]) => ({
    ...ctx, status: 'OK' as const, collection: String(r.collection ?? ''), metric, value: m.value,
    low: m.low ?? null, high: m.high ?? null, n: r.n, excluded, reason: '',
  }))
}

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsvLines(rows: SeriesRow[]): string[] {
  return rows.map((r) => SERIES_HEADER.map((h) => cell(r[h])).join(','))
}

function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out
}

export function parseSeries(text: string): SeriesRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return []
  const head = splitCsvLine(lines[0]!)
  const num = (s: string | undefined) => (s === undefined || s === '' ? null : Number(s))
  return lines.slice(1).map((line) => {
    const c = splitCsvLine(line)
    const get = (k: string) => c[head.indexOf(k)]
    return {
      date: get('date') ?? '', split: get('split') ?? '', status: (get('status') ?? 'FAILED') as RowStatus,
      collection: get('collection') ?? '', codeSha: get('codeSha') ?? '', codeTreeHash: get('codeTreeHash') ?? '',
      configHash: get('configHash') ?? '', metric: get('metric') ?? '', value: num(get('value')), low: num(get('low')),
      high: num(get('high')), n: Number(get('n') ?? 0), excluded: Number(get('excluded') ?? 0), reason: get('reason') ?? '',
    }
  })
}
