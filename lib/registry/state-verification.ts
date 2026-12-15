/**
 * When is a document's state tag trusted enough to EXCLUDE it from another
 * state's search? (plan ST1.03.03; RT2-16, RT1-12)
 *
 * Only when it is verified: a source span from the document's own text
 * (evidence.jurisdictionStateSpan, written by the metadata extractor, S2.03),
 * or a human review: a person edited the state field, or accepted the row
 * one at a time in registry review. Folder names never verify a tag ("MP
 * 2041 Dehradun" read as Madhya Pradesh, gap B4), and neither does the bulk
 * "approved" status (bulk accept sets it for every row at once).
 *
 * Pure: the export script (scripts/ops/export-registry-payloads.ts) feeds it
 * registry rows with their history and writes the result into the payload
 * as `jurisdictionStateVerified`.
 */

export interface HistoryRow {
  changedBy: string | null
  reason: string | null
  change: unknown
}

export interface StateTagInput {
  jurisdictionState: string | null
  reviewStatus: string
  evidence: unknown
  history: HistoryRow[]
}

/** The reason lib/registry/admin-store.ts writes for a single accept. */
export const SINGLE_ACCEPT_REASON = 'accept in registry review'

function hasSpan(evidence: unknown): boolean {
  const span = (evidence as { jurisdictionStateSpan?: { text?: unknown } } | null)?.jurisdictionStateSpan
  return typeof span?.text === 'string' && span.text.trim().length > 0
}

function changes(change: unknown, field: string): boolean {
  return !!change && typeof change === 'object' && field in (change as Record<string, unknown>)
}

export function stateTagVerified(row: StateTagInput): boolean {
  if (!row.jurisdictionState) return false
  if (hasSpan(row.evidence)) return true
  return row.history.some((h) => {
    if (!h.changedBy) return false
    if (changes(h.change, 'jurisdictionState')) return true
    return h.reason === SINGLE_ACCEPT_REASON && changes(h.change, 'reviewStatus')
  })
}
