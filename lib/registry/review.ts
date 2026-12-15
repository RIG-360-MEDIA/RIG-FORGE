/**
 * Registry review (plan S1.4.3; gaps B1, B2, B6, B7): what an admin may change
 * on a RagDocument, how each value is checked, and what an accept requires.
 * Pure: the routes (app/api/admin/registry) load and store.
 *
 * Every change is a {field: [before, after]} map, written to
 * RagDocumentHistory with the reviewer. Optimistic locking: a change names the
 * row version it was made on; a stale version is refused (409).
 */

export const DOC_TYPES = [
  'bylaw', 'master_plan', 'zoning_regulation', 'national_code', 'model_regulation', 'amendment',
  'government_order', 'circular', 'gazette', 'act', 'bill', 'guidance', 'other',
] as const
export const DOC_STATUSES = ['draft', 'notified', 'superseded', 'withdrawn', 'unknown'] as const
export const REVIEW_STATUSES = ['proposed', 'approved', 'rejected'] as const

/**
 * Columns added by the registry-versions stream (2026-12-08-rag-registry-versions.sql):
 * read and edited only when present in this database.
 */
export const OPTIONAL_COLUMNS = ['familyId', 'dateSource', 'amendsId', 'sourceUrl', 'publishedOn'] as const
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number]

/** Where a date came from (same list as RagDocument_dateSource_valid). */
export const DATE_SOURCES = ['title_page', 'gazette_ref', 'file_name_estimated', 'folder_estimated', 'manual'] as const

/**
 * Statuses that exist only with the later SQL (each widens RagDocument_status_valid):
 * 'amended' (2026-12-08-rag-registry-versions.sql) and 'model', a model text
 * not law by itself, such as BIS SP 73:2023 (2026-12-09-rag-registry-model-status.sql).
 */
export const VERSIONED_STATUSES = ['amended', 'model'] as const

type Kind = 'text' | 'longtext' | 'date' | 'year' | 'docType' | 'status' | 'id' | 'languages' | 'dateSource'

/** Fields an admin may edit, and how each is checked. */
export const EDITABLE: Record<string, Kind> = {
  title: 'longtext',
  jurisdictionState: 'text',
  jurisdictionCity: 'text',
  authority: 'text',
  docType: 'docType',
  status: 'status',
  notificationNo: 'text',
  gazetteDate: 'date',
  effectiveFrom: 'date',
  effectiveTo: 'date',
  year: 'year',
  supersedesId: 'id',
  inheritsFromId: 'id',
  authoritativeLanguage: 'text',
  languages: 'languages',
  reviewNote: 'longtext',
  familyId: 'id',
  amendsId: 'id',
  dateSource: 'dateSource',
}

export type DocValues = Record<string, unknown> & { id: string }

export type FieldChange = Record<string, [unknown, unknown]>

const DATE = /^\d{4}-\d{2}-\d{2}$/

function dayString(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v).slice(0, 10)
}

/** Comparable form of a stored value, so "no change" is not recorded. */
function comparable(kind: Kind, v: unknown): unknown {
  if (kind === 'date') return dayString(v)
  if (kind === 'languages') return JSON.stringify(Array.isArray(v) ? v : [])
  return v ?? null
}

function parseValue(field: string, kind: Kind, raw: unknown, selfId: string, versioned: boolean): { ok: true; value: unknown } | { ok: false; error: string } {
  const empty = raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')
  switch (kind) {
    case 'text':
    case 'longtext': {
      if (empty) return { ok: true, value: null }
      if (typeof raw !== 'string') return { ok: false, error: `${field} must be text` }
      const max = kind === 'text' ? 200 : 2000
      if (raw.trim().length > max) return { ok: false, error: `${field} must be ${max} characters or fewer` }
      return { ok: true, value: raw.trim() }
    }
    case 'date': {
      if (empty) return { ok: true, value: null }
      if (typeof raw !== 'string' || !DATE.test(raw) || Number.isNaN(Date.parse(raw + 'T00:00:00Z'))) return { ok: false, error: `${field} must be a date (YYYY-MM-DD)` }
      if (new Date(raw + 'T00:00:00Z').toISOString().slice(0, 10) !== raw) return { ok: false, error: `${field} is not a real date` }
      return { ok: true, value: raw }
    }
    case 'year': {
      if (empty) return { ok: true, value: null }
      const n = Number(raw)
      if (!Number.isInteger(n) || n < 1850 || n > 2100) return { ok: false, error: 'year must be between 1850 and 2100' }
      return { ok: true, value: n }
    }
    case 'docType':
      return (DOC_TYPES as readonly string[]).includes(raw as string) ? { ok: true, value: raw } : { ok: false, error: `docType must be one of ${DOC_TYPES.join(', ')}` }
    case 'status': {
      const allowed: readonly string[] = versioned ? [...DOC_STATUSES, ...VERSIONED_STATUSES] : DOC_STATUSES
      return allowed.includes(raw as string) ? { ok: true, value: raw } : { ok: false, error: `status must be one of ${allowed.join(', ')}` }
    }
    case 'dateSource':
      if (empty) return { ok: true, value: null }
      return (DATE_SOURCES as readonly string[]).includes(raw as string) ? { ok: true, value: raw } : { ok: false, error: `dateSource must be one of ${DATE_SOURCES.join(', ')}` }
    case 'id': {
      if (empty) return { ok: true, value: null }
      if (typeof raw !== 'string' || raw.length > 100 || !/^[\w-]+$/.test(raw)) return { ok: false, error: `${field} must be a document id` }
      if (raw === selfId && field !== 'familyId') return { ok: false, error: `${field} cannot point at the document itself` }
      return { ok: true, value: raw }
    }
    case 'languages': {
      if (empty) return { ok: true, value: [] }
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null
      if (!list || !list.every((x) => typeof x === 'string')) return { ok: false, error: 'languages must be a list' }
      return { ok: true, value: [...new Set((list as string[]).map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 10) }
    }
  }
}

export interface PatchResult {
  ok: true
  /** Values to write for the main columns. */
  data: Record<string, unknown>
  /** Values for optional columns (written only when the column exists). */
  optional: Partial<Record<OptionalColumn, unknown>>
  change: FieldChange
}

/**
 * Check an edit against the current row. Unknown fields are refused; fields
 * whose value does not change are dropped. `optionalPresent`: which optional
 * columns exist in this database.
 */
export function validatePatch(
  fields: Record<string, unknown>,
  current: DocValues,
  optionalPresent: readonly OptionalColumn[] = [],
): PatchResult | { ok: false; error: string } {
  const data: Record<string, unknown> = {}
  const optional: Partial<Record<OptionalColumn, unknown>> = {}
  const change: FieldChange = {}
  for (const [field, raw] of Object.entries(fields)) {
    const kind = EDITABLE[field]
    if (!kind) return { ok: false, error: `${field} cannot be edited here` }
    const isOptional = (OPTIONAL_COLUMNS as readonly string[]).includes(field)
    if (isOptional && !optionalPresent.includes(field as OptionalColumn)) return { ok: false, error: `${field} is not available in this database yet` }
    const v = parseValue(field, kind, raw, current.id, optionalPresent.includes('amendsId'))
    if (!v.ok) return v
    if (comparable(kind, v.value) === comparable(kind, current[field])) continue
    change[field] = [kind === 'date' ? dayString(current[field]) : current[field] ?? null, v.value]
    if (isOptional) optional[field as OptionalColumn] = v.value
    else data[field] = kind === 'date' && v.value ? new Date(`${v.value}T00:00:00Z`) : v.value
  }
  // A date a person sets is a 'manual' date (RagDocument_date_has_source):
  // unless the same edit names its source, the source becomes manual.
  const datesChanged = 'effectiveFrom' in change || 'year' in change
  if (datesChanged && optionalPresent.includes('dateSource') && !('dateSource' in fields) && current.dateSource !== 'manual') {
    change.dateSource = [current.dateSource ?? null, 'manual']
    optional.dateSource = 'manual'
  }
  const merged = { ...current, ...Object.fromEntries(Object.entries(change).map(([k, [, after]]) => [k, after])) }
  const from = dayString(merged.effectiveFrom)
  const to = dayString(merged.effectiveTo)
  if (from && to && from > to) return { ok: false, error: 'effectiveFrom must be on or before effectiveTo' }
  return { ok: true, data, optional, change }
}

/** Why this row may not be accepted as it stands; null when it may. */
export function acceptBlocker(doc: DocValues): string | null {
  if (doc.status === 'unknown' && !(typeof doc.reviewNote === 'string' && doc.reviewNote.trim())) {
    return 'Status is "unknown": add a review note saying why before accepting'
  }
  if (!doc.docType) return 'Set the document type first'
  const from = dayString(doc.effectiveFrom)
  const to = dayString(doc.effectiveTo)
  if (from && to && from > to) return 'effectiveFrom must be on or before effectiveTo'
  return null
}

/** Is any date missing (the "missing date" filter and a review hint)? */
export function missingDate(doc: Pick<DocValues, 'gazetteDate' | 'effectiveFrom'>): boolean {
  return !doc.gazetteDate && !doc.effectiveFrom
}

export interface ListFilters {
  state?: string
  docType?: string
  status?: string
  reviewStatus?: string
  missingDate?: boolean
  /** Found by the bylaws source watcher (server "watch", or promoted from it). */
  watched?: boolean
  q?: string
}

/** Parse list filters from query parameters, dropping unknown values. */
export function parseFilters(q: URLSearchParams): ListFilters {
  const pick = <T extends string>(v: string | null, allowed: readonly T[]) => (v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined)
  const state = q.get('state')?.trim()
  const text = q.get('q')?.trim()
  return {
    state: state ? state.slice(0, 100) : undefined,
    docType: pick(q.get('docType'), DOC_TYPES),
    status: pick(q.get('status'), [...DOC_STATUSES, ...VERSIONED_STATUSES]),
    reviewStatus: pick(q.get('reviewStatus'), REVIEW_STATUSES),
    missingDate: q.get('missingDate') === '1',
    watched: q.get('watched') === '1',
    q: text ? text.slice(0, 200) : undefined,
  }
}
