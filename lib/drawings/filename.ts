/**
 * Drawing names from NAS file names, e.g. "A-101_R2_Ground Floor Plan.pdf",
 * "ST000 - Column Center Line.pdf" or "TRIJYA_TOWER_FRAMING_PLAN_30-09-2021_-SH-4.pdf".
 * Tuned on the firm's real index (scripts/drawing-register-real-check.ts
 * prints the measured parse rate). Pure.
 */
import { compareRevisions, compareSheetNumbers, disciplineFromNumber, normalizeRevision, normalizeSheetNumber } from './rules'

export interface ParsedDrawingName { number: string; revision: string | null; title: string; date: string | null; discipline: string | null }
export type ParseResult = { ok: true; value: ParsedDrawingName } | { ok: false; reason: 'not_drawing_file' | 'no_sheet_number' | 'no_title' }

const EXT = /\.(pdf|dwg|dxf)$/i
const DRAWING_WORDS = /\b(plan|plans|section|sections|elevation|elevations|detail|details|layout|sheet|drawing|drawings|framing|foundation|ceiling|wiring|plumbing|structure|structural|facade|furniture|column|beam|slab|staircase|toilet|site|roof|terrace|basement|floor|door|window|working)\b/i
const NOT_DRAWING = /\b(quotation|quote|invoice|offer|letter|manual|report|bill|receipt|agreement|estimate|boq|brochure|catalogue|catalog|price|gst|scan|scanner|minutes|mom|resume|cv|proposal|appendix|annexure|valuation|affidavit)\b/i

const pad = (n: string) => n.padStart(2, '0')

/** A date in the name (dd-mm-yyyy, dd_mm_yy, yyyy-mm-dd) as YYYY-MM-DD, and the name without it. */
function takeDate(s: string): { date: string | null; rest: string } {
  const valid = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d))
    return y >= 1990 && y <= 2100 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(String(m))}-${pad(String(d))}` : null
  }
  const iso = s.match(/(?<!\d)(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)/) ?? s.match(/(?<![\dA-Za-z])(20\d{2})(\d{2})(\d{2})(?!\d)/)
  if (iso) {
    const v = valid(+iso[1], +iso[2], +iso[3])
    if (v) return { date: v, rest: s.replace(iso[0], ' ') }
  }
  const dmy = s.match(/(?<!\d)(\d{1,2})[-_.](\d{1,2})[-_.]{1,2}(\d{4}|\d{2})(?!\d)/)
  if (dmy) {
    const y = dmy[3].length === 2 ? 2000 + +dmy[3] : +dmy[3]
    const v = valid(y, +dmy[2], +dmy[1])
    if (v) return { date: v, rest: s.replace(dmy[0], ' ') }
  }
  return { date: null, rest: s }
}

/** Does this file name look like a drawing at all (for measuring and import)? */
export function looksLikeDrawing(fileName: string): boolean {
  if (!EXT.test(fileName)) return false
  const base = fileName.replace(EXT, '').replace(/[_]+/g, ' ')
  if (NOT_DRAWING.test(base)) return false
  return /\.(dwg|dxf)$/i.test(fileName) || DRAWING_WORDS.test(base) || /^[A-Z]{1,3}[ ._-]?\d{2,4}(?!\d)/i.test(base)
}

const SEP = '[\\s._-]'
// Sheet number patterns, tried in order. Each returns the number and the text it covered.
const NUMBER_PATTERNS: Array<{ re: RegExp; num: (m: RegExpMatchArray) => string }> = [
  // Revit's default sheet export: "<project> - Sheet - A102 - FIRST FLOOR PLAN"; the project name is dropped
  { re: /^.*?\s-\s*Sheet\s*-\s*([A-Za-z0-9](?:[A-Za-z0-9._ -]{0,28}[A-Za-z0-9])?)\s*-\s+/i, num: (m) => m[1].replace(/\s*-\s*/g, '-') },
  // "A-101 ...", "ST000 - ...", "SA_16 ...", "A111-FIRST ..."
  // (kept as written, separators made "-": A101 stays A101, SA_16 becomes SA-16)
  { re: new RegExp(`^([A-Z]{1,3}(?:-\\d{1,4}|${SEP}?\\d{2,4})[A-Z]?)(?=${SEP}|$)`, 'i'), num: (m) => m[1].replace(/[\s_.]+/g, '-') },
  // "... -SH-4", "... SHEET 12"
  { re: new RegExp(`(?:^|${SEP})(SH(?:EET)?)${SEP}*(\\d{1,3})(?=${SEP}|$)`, 'i'), num: (m) => `SH-${m[2]}` },
  // "... ST-05 ...", "... A-101" anywhere, with a separator inside
  { re: new RegExp(`(?:^|${SEP})([A-Z]{1,2}-\\d{2,4})(?=${SEP}|$)`, 'i'), num: (m) => m[1] },
  // "5-SECTION", "04 - ELEVATION": a set's sequence number
  { re: /^(\d{1,3})\s*[-_.]\s*(?=[A-Z])/i, num: (m) => m[1] },
  // "02 TOILET 1 DETAIL": two or three digits, then words
  { re: /^(\d{2,3})\s+(?=[A-Z]{2})/i, num: (m) => m[1] },
]

const REVISION_PATTERNS: RegExp[] = [
  new RegExp(`(?:^|${SEP}|\\()(REV(?:ISION)?\\.?${SEP}*[A-Z0-9]{1,3})(?=${SEP}|\\)|$)`, 'i'),
  new RegExp(`(?:^|${SEP}|\\()([RPC]${SEP}?\\d{1,2})(?=${SEP}|\\)|$)`, 'i'),
]

function tidy(s: string): string {
  return s
    .replace(/\(\d+\)|\bcopy\b/gi, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s*-\s*(?=-|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,:;_-]+|[\s.,:;_-]+$/g, '')
    .trim()
}

/** Parse one file name (or path) into sheet number, revision, title and date. */
export function parseDrawingFileName(pathOrName: string): ParseResult {
  const fileName = pathOrName.split('/').pop() ?? pathOrName
  if (!EXT.test(fileName)) return { ok: false, reason: 'not_drawing_file' }
  let s = fileName.replace(EXT, '').replace(/\.pdf$/i, '').trim()
  const { date, rest } = takeDate(s)
  s = rest

  let number: string | null = null
  for (const p of NUMBER_PATTERNS) {
    const m = s.match(p.re)
    if (m) { number = normalizeSheetNumber(p.num(m)); s = s.replace(m[0], ' '); break }
  }
  if (!number) return { ok: false, reason: 'no_sheet_number' }

  let revision: string | null = null
  for (const re of REVISION_PATTERNS) {
    const m = s.match(re)
    const code = m ? normalizeRevision(m[1]) : null
    if (m && code) { revision = code; s = s.replace(m[1], ' '); break }
  }
  const title = tidy(s)
  if (title.length < 2 || !/[A-Za-z]{2}/.test(title)) return { ok: false, reason: 'no_title' }
  return { ok: true, value: { number, revision, title: title.slice(0, 200), date, discipline: disciplineFromNumber(number) } }
}

export interface ImportSheet {
  number: string; title: string; discipline: string | null; nasPath: string
  revision: string; revisionDate: string | null; files: number
}

/** A date in a folder name: "18-08-18", "07-09--18", "27092018", "2024-05-10". */
export function folderDate(folder: string): string | null {
  const t = folder.trim()
  const compact = t.match(/^(\d{2})(\d{2})(\d{4})$/)
  if (compact) return takeDate(`${compact[1]}-${compact[2]}-${compact[3]}`).date
  return /^[\d\s._-]+$/.test(t) ? takeDate(t.replace(/[-_.]+/g, '-')).date : null
}

function dateOf(path: string, fileDate: string | null): string | null {
  if (fileDate) return fileDate
  const parts = path.split('/').slice(0, -1).reverse()
  for (const f of parts) { const d = folderDate(f); if (d) return d }
  return null
}

/**
 * Group parsed files into one sheet per number. The newest file (by the date
 * in its name or its folder, then by revision) gives the title, path and
 * revision; with no revision in any name the revision is R0 (stated in the
 * preview, not guessed further). A bare sequence number ("1-ground floor")
 * that is reused for different titles is not a sheet number: refused.
 */
export function groupForImport(paths: readonly string[]): { sheets: ImportSheet[]; failed: Array<{ path: string; reason: string }> } {
  const failed: Array<{ path: string; reason: string }> = []
  const parsed: Array<{ path: string; v: ParsedDrawingName; date: string | null }> = []
  for (const path of paths) {
    const r = parseDrawingFileName(path)
    if (r.ok) parsed.push({ path, v: r.value, date: dateOf(path, r.value.date) })
    else failed.push({ path, reason: r.reason })
  }
  const titles = new Map<string, Set<string>>()
  for (const p of parsed) {
    if (!/^\d+$/.test(p.v.number)) continue
    titles.set(p.v.number, (titles.get(p.v.number) ?? new Set()).add(p.v.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()))
  }
  const bySheet = new Map<string, ImportSheet>()
  for (const p of parsed) {
    if ((titles.get(p.v.number)?.size ?? 0) > 1) { failed.push({ path: p.path, reason: 'sequence_number_reused' }); continue }
    const had = bySheet.get(p.v.number)
    const rev = p.v.revision ?? 'R0'
    const newer = !had || (p.date ?? '') > (had.revisionDate ?? '') || ((p.date ?? '') === (had.revisionDate ?? '') && (compareRevisions(rev, had.revision) ?? 0) > 0)
    const row: ImportSheet = newer
      ? { number: p.v.number, title: p.v.title, discipline: p.v.discipline, nasPath: p.path, revision: rev, revisionDate: p.date, files: (had?.files ?? 0) + 1 }
      : { ...had, files: had.files + 1 }
    bySheet.set(p.v.number, row)
  }
  return { sheets: [...bySheet.values()].sort((a, b) => compareSheetNumbers(a.number, b.number)), failed }
}

/** Folder as typed: leading slash, no trailing slash, no "..". Null when unusable. */
export function normalizeFolder(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const f = '/' + raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return f.length > 1 && f.length <= 1000 && !f.split('/').includes('..') ? f : null
}
