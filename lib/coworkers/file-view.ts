/**
 * Looking into a file on the page. The web app never opens a file: it asks for its words, and the worker takes them out
 * in the locked box. Pictures and PDFs are drawn by the person's own browser from the same bytes as the download.
 */
import type { CoworkerDb } from './db'
import type { FileView } from './files'
import type { Person } from './passkeys'
import { cutText } from './record'

const SHOWN = 200_000
export interface Sheet { name: string; rows: string[][]; more: boolean }
export interface FileLook {
  id: string; name: string; type: string; size: number; at: Date; source: FileView['source']
  /** Not yet: the worker is taking the words out. */
  ready: boolean
  text: string | null; sheets: Sheet[] | null; more: boolean
  /** Why there are no words. */
  why: string | null
  notes: string[]
}
interface Row { id: string; name: string; type: string; size: number; createdAt: Date; source: FileView['source']; text: string | null; cut: boolean; whyNoText: string | null; notes: string[] }

/** Null when there is no such file, it was wiped, or it belongs to someone else: the page cannot tell which. */
export async function lookInside(db: CoworkerDb, who: Person, id: string, now = new Date()): Promise<FileLook | null> {
  return db.tx(async (q) => {
    const [f] = await q<Row>(
      `SELECT "id","name","type","size","createdAt","source",left("text", ${SHOWN}) AS "text", length("text") > ${SHOWN} AS "cut","whyNoText","notes" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND octet_length("bytes") > 0`, who.orgId, who.userId, id)
    if (!f) return null
    const picture = f.type === 'png' || f.type === 'jpg'
    const ready = picture || f.text !== null || f.whyNoText !== null
    if (!ready) await q(`UPDATE "CoworkerFile" SET "wantText" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "wantText" IS NULL AND "text" IS NULL`, who.orgId, who.userId, id, now.toISOString())
    const text = f.text === null ? null : cutText(f.text, SHOWN)
    const sheets = text === null ? null : f.type === 'xlsx' ? sheetsOf(text) : f.type === 'csv' ? [csvOf(text)] : null
    return { id: f.id, name: f.name, type: f.type, size: f.size, at: f.createdAt, source: f.source, ready, text: sheets ? null : text, sheets, more: f.cut === true, why: f.whyNoText, notes: f.notes }
  })
}

const MOST_ROWS = 1000
const MOST_COLUMNS = 60
const columnOf = (letters: string): number => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

/** The box writes a sheet as lines of `A1: 12 (=6*2) | B1: x`. Here it becomes rows again, empty cells in their place. */
export function sheetsOf(text: string): Sheet[] {
  return text.split(/^\[sheet (?=.*\]$)/m).slice(1).map((part) => {
    const [head = '', ...lines] = part.trimEnd().split('\n')
    // A cell may hold line breaks: a line that does not begin with a cell name belongs to the one before.
    const rows = lines.reduce<string[]>((out, l) => (/^[A-Z]{1,3}\d+: /.test(l) || out.length === 0 ? [...out, l] : [...out.slice(0, -1), `${out.at(-1)}\n${l}`]), []).filter((l) => l.trim() !== '')
    const at = (l: string): number => Number(/^[A-Z]{1,3}(\d+)/.exec(l)?.[1] ?? 0)
    const last = Math.min(MOST_ROWS, at(rows.at(-1) ?? ''))
    const byRow = new Map(rows.map((l) => [at(l), l]))
    const full = Array.from({ length: last }, (_x, i) => cellsOf(byRow.get(i + 1) ?? ''))
    return { name: head.replace(/\]\s*$/, ''), rows: full, more: rows.length > 0 && at(rows.at(-1)!) > MOST_ROWS }
  })
}
function cellsOf(line: string): string[] {
  const cells = line.split(/ \| (?=[A-Z]{1,3}\d+: )/).flatMap((c): Array<[number, string]> => { const m = /^([A-Z]{1,3})\d+: ([^]*)$/.exec(c); return m ? [[columnOf(m[1]!), m[2]!]] : [] })
  const wide = Math.min(MOST_COLUMNS, Math.max(0, ...cells.map(([n]) => n + 1)))
  const by = new Map(cells)
  return Array.from({ length: wide }, (_x, i) => by.get(i) ?? '')
}

export function csvOf(text: string): Sheet {
  const first = text.slice(0, 2000).split('\n')[0] ?? ''
  const mark = [',', ';', '\t'].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a))
  const rows: string[][] = [['']]
  let quoted = false
  for (let i = 0; i < text.length && rows.length <= MOST_ROWS + 1; i++) {
    const c = text[i]!
    const row = rows.at(-1)!
    if (quoted) { if (c !== '"') row[row.length - 1] += c; else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++ } else quoted = false }
    else if (c === '"' && row.at(-1) === '') quoted = true
    else if (c === mark) row.push('')
    else if (c === '\n') rows.push([''])
    else if (c !== '\r') row[row.length - 1] += c
  }
  const kept = rows.filter((r) => r.some((x) => x !== ''))
  return { name: '', rows: kept.slice(0, MOST_ROWS).map((r) => r.slice(0, MOST_COLUMNS)), more: kept.length > MOST_ROWS }
}
