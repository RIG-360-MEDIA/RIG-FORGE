/**
 * Registry field values under review (plan P2 S2.03, AR2-05; MC-07): which
 * fields exist, how a value a person types is checked, which proposals the
 * queue shows first, and the hash that makes a proposal unique. Pure.
 *
 * A field value is a RagFieldValue row (2026-12-15-rag-registry-v2.sql):
 * proposed by a rule, the local LLM, the v2 backfill or the legacy reset, and
 * approved only by a person.
 */
import { createHash } from 'node:crypto'


export const STATE_NAMES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland',
  'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Chandigarh', 'Puducherry', 'Ladakh', 'Dadra and Nagar Haveli and Daman and Diu', 'Lakshadweep', 'Andaman and Nicobar Islands',
] as const
export const INSTRUMENT_KINDS = ['principal', 'consolidation', 'amendment', 'government_order', 'notification', 'circular', 'draft', 'model', 'guidance', 'other'] as const
const DOC_STATUSES = ['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown', 'model'] as const
const DOC_TYPES = ['bylaw', 'master_plan', 'zoning_regulation', 'national_code', 'model_regulation', 'amendment', 'government_order', 'circular', 'gazette', 'act', 'bill', 'guidance', 'other'] as const

type Kind = 'state' | 'text' | 'longtext' | 'kind' | 'status' | 'docType' | 'date' | 'year' | 'lang' | 'id' | 'range'

/** Every field the queue knows, and how its value is checked. */
export const REVIEW_FIELDS: Record<string, Kind> = {
  jurisdictionState: 'state', instrumentKind: 'kind', status: 'status',
  jurisdictionCity: 'text', docType: 'docType', effectiveFrom: 'date', validDuring: 'range', workId: 'id',
  authority: 'text', notificationNo: 'text', gazetteDate: 'date', effectiveTo: 'date', year: 'year',
  authoritativeLanguage: 'lang', title: 'longtext', titleEn: 'longtext', supersedesId: 'id',
}

/** Fields the search uses as hard filters (K14): reviewed first. */
export const FILTER_FIELDS = ['jurisdictionState', 'instrumentKind', 'status'] as const
const SECOND = new Set(['jurisdictionCity', 'docType', 'effectiveFrom', 'validDuring', 'workId'])

/** 1 = a hard filter, 2 = edition and place, 3 = the rest. */
export function priorityOf(field: string): number {
  if ((FILTER_FIELDS as readonly string[]).includes(field)) return 1
  return SECOND.has(field) ? 2 : 3
}

/** Stable JSON: object keys sorted, undefined as null. */
function canonical(v: unknown): string {
  if (v === undefined || v === null) return 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}

/** md5 of the canonical JSON of a value (RagFieldValue.valueHash). */
export function valueHash(value: unknown): string {
  return createHash('md5').update(canonical(value)).digest('hex')
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const realDate = (s: string) => DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const RANGE = /^\[(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})?\)$/

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string }

/** Check a value typed in the review queue for `field`. */
export function parseFieldValue(field: string, raw: unknown): Parsed {
  const kind = REVIEW_FIELDS[field]
  if (!kind) return { ok: false, error: `${field} is not a reviewable field` }
  const s = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : ''
  if (!s) return { ok: false, error: `${field}: give a value (or reject the proposal)` }
  const oneOf = (list: readonly string[]): Parsed => (list.includes(s) ? { ok: true, value: s } : { ok: false, error: `${field} must be one of ${list.join(', ')}` })
  switch (kind) {
    case 'state': return oneOf(STATE_NAMES)
    case 'kind': return oneOf(INSTRUMENT_KINDS)
    case 'status': return oneOf(DOC_STATUSES)
    case 'docType': return oneOf(DOC_TYPES)
    case 'lang': return oneOf(['en', 'hi'])
    case 'text': return s.length <= 200 ? { ok: true, value: s } : { ok: false, error: `${field} must be 200 characters or fewer` }
    case 'longtext': return s.length <= 2000 ? { ok: true, value: s } : { ok: false, error: `${field} must be 2000 characters or fewer` }
    case 'id': return /^[\w-]{1,100}$/.test(s) ? { ok: true, value: s } : { ok: false, error: `${field} must be an id` }
    case 'date': return realDate(s) ? { ok: true, value: s } : { ok: false, error: `${field} must be a real date (YYYY-MM-DD)` }
    case 'year': {
      if (!/^\d{4}$/.test(s)) return { ok: false, error: 'year must be four digits' }
      const n = Number(s)
      return n >= 1850 && n <= 2100 ? { ok: true, value: n } : { ok: false, error: 'year must be between 1850 and 2100' }
    }
    case 'range': {
      const m = RANGE.exec(s)
      if (!m || !realDate(m[1]!) || (m[2] && !realDate(m[2]))) return { ok: false, error: `${field} must look like [YYYY-MM-DD,YYYY-MM-DD) or [YYYY-MM-DD,)` }
      if (m[2] && m[2] <= m[1]!) return { ok: false, error: `${field}: the end must be after the start (an empty range is refused)` }
      return { ok: true, value: s }
    }
  }
}

export const QUEUE_STATUSES = ['proposed', 'approved', 'rejected', 'draft'] as const

export interface QueueFilters { status: string; field?: string; documentId?: string; page: number }

export function parseQueueFilters(q: URLSearchParams): QueueFilters {
  const status = (QUEUE_STATUSES as readonly string[]).includes(q.get('status') ?? '') ? q.get('status')! : 'proposed'
  const field = q.get('field') ?? ''
  const doc = q.get('doc')?.trim() ?? ''
  return {
    status,
    ...(REVIEW_FIELDS[field] ? { field } : {}),
    ...(/^[\w-]{1,100}$/.test(doc) ? { documentId: doc } : {}),
    page: Math.max(1, Math.min(1000, Number(q.get('page')) || 1)),
  }
}
