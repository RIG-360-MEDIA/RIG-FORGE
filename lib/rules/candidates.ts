/**
 * Rule candidates as written by services/ingest (forge_ingest.rules_cli):
 * one JSON line per (table row, parameter), with the page check's verdict.
 * Mapped here to RuleRow (for the offline gold check) and to the database
 * columns (for scripts/rules/load-rules.ts).
 */
import type { Band, RuleParameter, RuleRow } from './find-rule'

/** [lo, hi, loInclusive, hiInclusive]; hi null = open. */
export type CandidateBand = [number, number | null, boolean, boolean] | null

export interface Candidate {
  document_id: string
  file_name: string
  table_id: string
  table_label: string
  clause: string
  page_start: number
  page_end: number
  row_index: number
  row_cells: string[]
  parameter: RuleParameter
  use_type: string
  sub_use: string
  plot_area: CandidateBand
  road_width: CandidateBand
  plotAreaRange: string | null
  roadWidthRange: string | null
  value: number
  value_text: string
  unit_printed: string
  unit_si: string
  original_text: string
  conditions: Record<string, unknown>
  verified: boolean
  verify_reason: string
  verified_page: number | null
  verified_lines: string
  extractor: string
  verifier: string
}

function band(b: CandidateBand): Band | null {
  if (!b) return null
  const [lo, hi, li, hiInc] = b
  return { lower: lo === 0 && li ? null : lo, upper: hi, lowerInclusive: li, upperInclusive: hiInc }
}

export function candidateId(c: Candidate): string {
  return `x-${c.document_id}-${c.table_id}-${c.row_index}-${c.parameter}`
}

export function candidateToRow(c: Candidate): RuleRow {
  const terrain = c.conditions?.terrain === 'hills' ? 'hills' : c.conditions?.terrain === 'plains' ? 'plains' : null
  return {
    id: candidateId(c), documentId: c.document_id, documentName: c.file_name, parameter: c.parameter, useType: c.use_type,
    terrain, plotArea: band(c.plot_area), roadWidth: band(c.road_width), value: c.value,
    valueText: c.parameter === 'parking' ? c.value_text : null, unitSi: c.unit_si,
    page: c.verified_page ?? c.page_start, originalText: c.original_text, effectiveFrom: null, effectiveTo: null,
    subUse: c.sub_use || null, tableLabel: c.table_label || null, printed: c.parameter === 'parking' ? null : c.value_text,
    columnLabel: c.parameter === 'parking' ? null : c.unit_printed || null,
    areaType: c.conditions?.area === 'built_up' ? 'built_up' : c.conditions?.area === 'non_built_up' ? 'non_built_up' : null,
  }
}
