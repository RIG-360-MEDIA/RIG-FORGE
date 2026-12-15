/**
 * Case table model (plan S5.11): parse the markdown table the server writes
 * (renderCaseTable in lib/rag/answer-v2/answer-modes.ts), sort it, and read
 * the source column (document, page, status, [n]). Defensive: anything that
 * is not a table of the expected shape is left to the plain markdown renderer.
 */
import { cellText } from './sanitize-cell'

export interface SourceInfo {
  document: string
  page: number | null
  status: string
  cite: number | null
}

export interface CaseTableModel {
  headers: string[]
  rows: string[][]
}

export type SortDir = 'asc' | 'desc'

const splitRow = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

/** Parse a GFM table (header, separator, rows). Null when it is not one. */
export function parseMarkdownTable(md: string): CaseTableModel | null {
  const lines = md.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const i = lines.findIndex((l, k) => l.startsWith('|') && /^\|?\s*:?-{3,}/.test(lines[k + 1] ?? ''))
  if (i < 0) return null
  const headers = splitRow(lines[i]!)
  const rows: string[][] = []
  for (const l of lines.slice(i + 2)) {
    if (!l.startsWith('|')) break
    const cells = splitRow(l)
    while (cells.length < headers.length) cells.push('')
    rows.push(cells.slice(0, headers.length))
  }
  return headers.length >= 2 && rows.length ? { headers, rows } : null
}

const NUM = /-?\d[\d,]*(?:\.\d+)?/

/** Numeric value of a cell (first number, commas ignored) or null. */
export function numericValue(cell: string): number | null {
  const m = cellText(cell).match(NUM)
  if (!m) return null
  const n = Number(m[0].replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

/** A new, sorted copy (the input is not changed). Numbers sort as numbers; text by locale; empty cells last. */
export function sortRows(rows: string[][], col: number, dir: SortDir): string[][] {
  const sign = dir === 'asc' ? 1 : -1
  const empty = (c: string) => { const t = cellText(c); return t === '' || t === '-' }
  return [...rows].sort((a, b) => {
    const x = a[col] ?? '', y = b[col] ?? ''
    if (empty(x) !== empty(y)) return empty(x) ? 1 : -1
    const nx = numericValue(x), ny = numericValue(y)
    if (nx !== null && ny !== null && nx !== ny) return (nx - ny) * sign
    if (nx !== null && ny !== null) return 0
    return cellText(x).localeCompare(cellText(y), undefined, { numeric: true }) * sign
  })
}

/** "Doc name, p. 12, notified, current [2]" (or Hindi "पृष्ठ 12") -> parts. */
export function parseSource(cell: string): SourceInfo {
  let t = cellText(cell)
  let cite: number | null = null
  const c = t.match(/\[(\d{1,3})\]\s*$/)
  if (c) { cite = Number(c[1]); t = t.slice(0, c.index).trim() }
  const parts = t.split(',').map((s) => s.trim()).filter(Boolean)
  const pi = parts.findIndex((p) => /^(?:p\.?|पृष्ठ)\s*\d+$/i.test(p))
  const page = pi >= 0 ? Number(parts[pi]!.replace(/\D+/g, '')) : null
  const document = parts[0] ?? ''
  const status = parts.filter((_, k) => k !== 0 && k !== pi).join(', ')
  return { document, page, status, cite }
}

/** Index of the source column (the last), when its header says source. */
export function sourceColumn(headers: string[]): number {
  const last = headers.length - 1
  return /^(?:source|स्रोत)$/i.test(cellText(headers[last] ?? '')) ? last : -1
}

export type Segment = { kind: 'md'; text: string } | { kind: 'table'; table: CaseTableModel }

/** Split an answer into markdown text and case tables, in order. Text without a table is one md segment. */
export function splitTables(md: string): Segment[] {
  const lines = md.split('\n')
  const out: Segment[] = []
  let buf: string[] = []
  const flush = () => { if (buf.join('\n').trim()) out.push({ kind: 'md', text: buf.join('\n') }); buf = [] }
  for (let i = 0; i < lines.length; i++) {
    const isHead = lines[i]!.trim().startsWith('|') && /^\|?\s*:?-{3,}/.test((lines[i + 1] ?? '').trim())
    if (!isHead) { buf.push(lines[i]!); continue }
    let j = i + 2
    while (j < lines.length && lines[j]!.trim().startsWith('|')) j++
    const table = parseMarkdownTable(lines.slice(i, j).join('\n'))
    if (table) { flush(); out.push({ kind: 'table', table }) } else buf.push(...lines.slice(i, j))
    i = j - 1
  }
  flush()
  return out
}
