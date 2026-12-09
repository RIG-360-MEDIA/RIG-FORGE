/**
 * Drawing register and transmittals: pure rules.
 *
 * Evidence: Newforma Project Center keeps a permanent record of every
 * transmittal and each drawing revision issued; Procore tracks drawing
 * revisions (features/research-web.md section 2, 9 Dec). The issue sheet
 * (sheets as rows, issues as columns, the revision sent in each cell) is
 * office practice; treated here as convention. Revision series P (preliminary)
 * and C (contractual) follow the UK BS 1192 / ISO 19650 National Annex codes;
 * revisions are only ordered within one series. Discipline letters follow the
 * US National CAD Standard designators (A, S, M, E, P, L, I ...).
 */

export const SHEET_STATUSES = ['wip', 'for_approval', 'for_construction', 'superseded', 'void'] as const
export type SheetStatus = (typeof SHEET_STATUSES)[number]
export const SHEET_STATUS_LABEL: Record<SheetStatus, string> = {
  wip: 'Work in progress', for_approval: 'For approval', for_construction: 'For construction', superseded: 'Superseded', void: 'Void',
}

export const PURPOSES = ['for_approval', 'for_construction', 'for_information', 'for_tender'] as const
export type Purpose = (typeof PURPOSES)[number]
export const PURPOSE_LABEL: Record<Purpose, string> = {
  for_approval: 'For approval', for_construction: 'For construction', for_information: 'For information', for_tender: 'For tender',
}

const DISCIPLINES: Record<string, string> = {
  A: 'Architecture', AD: 'Architecture', S: 'Structure', ST: 'Structure', M: 'Mechanical', E: 'Electrical', EL: 'Electrical',
  P: 'Plumbing', PL: 'Plumbing', L: 'Landscape', LA: 'Landscape', I: 'Interior', ID: 'Interior', IN: 'Interior', F: 'Fire', FP: 'Fire',
  C: 'Civil', G: 'General', SA: 'Sanitary', HV: 'HVAC',
}

// ---------- sheet numbers ----------

/** Upper case, trimmed, inner spaces collapsed. */
export function normalizeSheetNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, ' ')
}

/** Letter and digit runs; separators are ignored, so A101 and A-101 sort together. */
function tokens(s: string): Array<string | number> {
  return (normalizeSheetNumber(s).match(/[A-Z]+|\d+/g) ?? []).map((t) => (/^\d/.test(t) ? Number(t) : t))
}

/** Natural order: A-101 < A-102 < A-110 < S-001; numbers compare as numbers. */
export function compareSheetNumbers(a: string, b: string): number {
  const x = tokens(a), y = tokens(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i], q = y[i]
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p - q
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    return p < q ? -1 : 1
  }
  return x.length - y.length || normalizeSheetNumber(a).localeCompare(normalizeSheetNumber(b))
}

/** Discipline from the letters before the number (A-101: Architecture), or null. */
export function disciplineFromNumber(number: string): string | null {
  const m = normalizeSheetNumber(number).match(/^([A-Z]{1,2})[\s._-]?\d/)
  return m ? DISCIPLINES[m[1]] ?? null : null
}

// ---------- revisions ----------

export interface ParsedRevision { series: string; n: number }

/** "R2", "Rev 3", "P01", "C1", "rev-b", "0" -> normalised code ("R2", "R3", "P01", "C1", "B", "0"); null when not a revision. */
export function normalizeRevision(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/^REV(?:ISION)?\.?[\s_-]*/, (m) => (m ? 'R' : ''))
  const t = s.replace(/[\s_.-]/g, '')
  if (/^R[A-Z]$/.test(t)) return t.slice(1)
  if (/^[A-Z]{0,2}\d{1,3}$/.test(t) || /^[A-Z]$/.test(t)) return t
  return null
}

/** Series and number: R2 -> (R, 2); P01 -> (P, 1); B -> (letter, 2); 3 -> ('', 3). */
export function parseRevision(raw: string): ParsedRevision | null {
  const c = normalizeRevision(raw)
  if (!c) return null
  if (/^[A-Z]$/.test(c)) return { series: '#letter', n: c.charCodeAt(0) - 64 }
  const m = c.match(/^([A-Z]{0,2})(\d+)$/)
  return m ? { series: m[1], n: Number(m[2]) } : null
}

/** Order within one series (R1 < R2 < R10); null when the series differ or a code is not a revision. */
export function compareRevisions(a: string, b: string): number | null {
  const x = parseRevision(a), y = parseRevision(b)
  if (!x || !y || x.series !== y.series) return null
  return x.n - y.n
}

export const sameRevision = (a: string, b: string) => (normalizeRevision(a) ?? a.trim().toUpperCase()) === (normalizeRevision(b) ?? b.trim().toUpperCase())

export interface RevisionRow { sheetId: string; code: string; date: Date }

/**
 * Is revision x newer than y? Same series: by code. Different series: by the
 * date each was made (the register's record), else unknown (false).
 */
export function isNewer(x: string, y: string, revs: readonly RevisionRow[]): boolean {
  const c = compareRevisions(x, y)
  if (c !== null) return c > 0
  const dx = revs.find((r) => sameRevision(r.code, x))?.date, dy = revs.find((r) => sameRevision(r.code, y))?.date
  return !!dx && !!dy && dx.getTime() > dy.getTime()
}

/** The sheet's newest revision made on or before `at` (every one when `at` is null). */
export function latestRevision(revs: readonly RevisionRow[], at: Date | null = null): string | null {
  let best: RevisionRow | null = null
  for (const r of revs) {
    if (at && r.date.getTime() > at.getTime()) continue
    if (!best) { best = r; continue }
    const c = compareRevisions(r.code, best.code)
    if (c !== null ? c > 0 : r.date.getTime() >= best.date.getTime()) best = r
  }
  return best?.code ?? null
}

/** Issued `code` on `at` while a newer revision of the sheet already existed. */
export function wasSupersededWhenSent(code: string, revs: readonly RevisionRow[], at: Date): boolean {
  return revs.some((r) => r.date.getTime() <= at.getTime() && !sameRevision(r.code, code) && isNewer(r.code, code, revs))
}

// ---------- transmittals ----------

/** Next number for a project: T-001, T-002 ... after the highest existing T-n. */
export function nextTransmittalNumber(existing: readonly string[]): string {
  const max = existing.reduce((m, s) => Math.max(m, Number(s.match(/^T-(\d+)$/i)?.[1] ?? 0)), 0)
  return `T-${String(max + 1).padStart(3, '0')}`
}

/** One recipient, whoever the person: "Mr Rao, MDDA" and "mdda" are the same desk when a company is given. */
export function recipientKey(toName: string, toCompany: string | null): string {
  return (toCompany?.trim() || toName.trim()).toLowerCase().replace(/\s+/g, ' ')
}

export interface SheetIn { id: string; number: string; title: string; currentRevision: string | null; status: SheetStatus }
export interface TransmittalIn { id: string; number: string; date: Date; toName: string; toCompany: string | null; purpose: Purpose; acknowledgedOn: Date | null }
export interface ItemIn { transmittalId: string; sheetId: string; revision: string }

export interface Cell { revision: string; superseded: boolean; latestThen: string | null }
export interface Holding { recipient: string; label: string; revision: string; current: boolean }
export interface MatrixRow { sheet: SheetIn; latest: string | null; cells: Record<string, Cell>; neverIssued: boolean; holdings: Holding[] }
export interface Matrix {
  columns: TransmittalIn[]
  rows: MatrixRow[]
  recipients: Array<{ key: string; label: string }>
  supersededSent: number
  neverIssued: number
  staleHoldings: number
}

/** The issue matrix: sheets by number, transmittals by date, what each recipient holds now. */
export function buildMatrix(sheets: readonly SheetIn[], revisions: readonly RevisionRow[], transmittals: readonly TransmittalIn[], items: readonly ItemIn[]): Matrix {
  const columns = [...transmittals].sort((a, b) => a.date.getTime() - b.date.getTime() || compareSheetNumbers(a.number, b.number))
  const byId = new Map(columns.map((t) => [t.id, t]))
  const recipients = new Map<string, string>()
  for (const t of columns) {
    const k = recipientKey(t.toName, t.toCompany)
    if (!recipients.has(k)) recipients.set(k, t.toCompany?.trim() || t.toName.trim())
  }
  let supersededSent = 0, staleHoldings = 0
  const rows = [...sheets].sort((a, b) => compareSheetNumbers(a.number, b.number)).map((sheet) => {
    const revs = revisions.filter((r) => r.sheetId === sheet.id)
    const latest = latestRevision(revs) ?? sheet.currentRevision
    const cells: Record<string, Cell> = {}
    const held = new Map<string, { revision: string; at: number }>()
    for (const it of items) {
      const t = it.sheetId === sheet.id ? byId.get(it.transmittalId) : undefined
      if (!t) continue
      const superseded = wasSupersededWhenSent(it.revision, revs, t.date)
      if (superseded) supersededSent++
      cells[t.id] = { revision: it.revision, superseded, latestThen: latestRevision(revs, t.date) }
      const k = recipientKey(t.toName, t.toCompany)
      const had = held.get(k)
      if (!had || isNewer(it.revision, had.revision, revs) || (!isNewer(had.revision, it.revision, revs) && t.date.getTime() > had.at)) {
        held.set(k, { revision: it.revision, at: t.date.getTime() })
      }
    }
    const holdings = [...held].map(([recipient, h]) => {
      const current = !latest || sameRevision(h.revision, latest)
      if (!current) staleHoldings++
      return { recipient, label: recipients.get(recipient) ?? recipient, revision: h.revision, current }
    })
    return { sheet, latest, cells, neverIssued: Object.keys(cells).length === 0, holdings }
  })
  return {
    columns, rows,
    recipients: [...recipients].map(([key, label]) => ({ key, label })),
    supersededSent, neverIssued: rows.filter((r) => r.neverIssued && r.sheet.status !== 'void').length, staleHoldings,
  }
}

// ---------- validation ----------

type Result<T> = { value: T } | { error: string }
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const isoDate = (v: unknown): Date | null | 'bad' => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'bad'
  const d = new Date(`${v}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? 'bad' : d
}

export interface SheetInput { number: string; title: string; discipline: string | null; status: SheetStatus; nasPath: string | null }

export function validateSheet(b: Record<string, unknown>): Result<SheetInput> {
  const number = str(b.number, 40)
  if (!number || !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(number)) return { error: 'Sheet number is required (letters, digits, - _ . /)' }
  const title = str(b.title, 200)
  if (!title) return { error: 'Sheet title is required' }
  const status = (b.status ?? 'wip') as SheetStatus
  if (!SHEET_STATUSES.includes(status)) return { error: 'Unknown sheet status' }
  const nasPath = str(b.nasPath, 1000)
  if (nasPath && (!nasPath.startsWith('/') || nasPath.includes('..'))) return { error: 'NAS path must start with / and not contain ..' }
  const n = normalizeSheetNumber(number)
  return { value: { number: n, title, discipline: str(b.discipline, 40) ?? disciplineFromNumber(n), status, nasPath } }
}

export interface RevisionInput { code: string; date: Date; description: string | null }

export function validateRevision(b: Record<string, unknown>): Result<RevisionInput> {
  const code = typeof b.code === 'string' ? normalizeRevision(b.code) : null
  if (!code) return { error: 'Revision code like R2, P01, C1 or B is required' }
  const date = isoDate(b.date)
  if (date === 'bad' || date === null) return { error: 'Revision date (YYYY-MM-DD) is required' }
  return { value: { code, date, description: str(b.description, 500) } }
}

export interface TransmittalInput {
  date: Date; toName: string; toCompany: string | null; purpose: Purpose; note: string | null
  items: Array<{ sheetId: string; revision: string }>
}

export function validateTransmittal(b: Record<string, unknown>): Result<TransmittalInput> {
  const date = isoDate(b.date)
  if (date === 'bad' || date === null) return { error: 'Transmittal date (YYYY-MM-DD) is required' }
  const toName = str(b.toName, 120)
  if (!toName) return { error: 'Who it goes to is required' }
  const purpose = b.purpose as Purpose
  if (!PURPOSES.includes(purpose)) return { error: 'Purpose must be for approval, construction, information or tender' }
  if (!Array.isArray(b.items) || b.items.length === 0) return { error: 'Tick at least one sheet' }
  if (b.items.length > 500) return { error: 'At most 500 sheets in one transmittal' }
  const items: TransmittalInput['items'] = []
  const seen = new Set<string>()
  for (const raw of b.items) {
    const it = (raw ?? {}) as Record<string, unknown>
    const sheetId = str(it.sheetId, 40)
    const revision = typeof it.revision === 'string' ? normalizeRevision(it.revision) : null
    if (!sheetId || !revision) return { error: 'Each sheet needs its revision' }
    if (seen.has(sheetId)) return { error: 'A sheet is listed twice' }
    seen.add(sheetId)
    items.push({ sheetId, revision })
  }
  return { value: { date, toName, toCompany: str(b.toCompany, 120), purpose, note: str(b.note, 2000), items } }
}
