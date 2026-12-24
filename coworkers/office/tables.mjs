/**
 * Takes the tables out of a file, cell by cell. Part of the boxed program (box.mjs): it gets bytes and gives rows, and
 * opens nothing itself. Numbers of an Excel file come as they are stored, not as they are shown, so sums stay exact.
 */
import { no, openZip, Say } from './parts.mjs'

const MAX_CELLS = 400_000

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
const bare = (html) => unescape(html.replace(/<br\s*\/?>|<\/p>\s*<p[^>]*>/g, '\n').replace(/<[^>]+>/g, '')).trim()

/** Stands for the answer of a formula that nobody worked out yet. The reader of Excel files would say 0, which is not true. */
export const OPEN = '\uE000open'
export async function markOpen(zip, bytes) {
  let any = false
  for (const f of Object.keys(zip.files).filter((x) => /^xl\/worksheets\/[^/]+\.xml$/.test(x))) {
    const was = await zip.file(f).async('string')
    const now = was.replace(/<c ([^>]*)>(<f[^>]*\/>|<f[^>]*>[^<]*<\/f>)(?:<v\s*\/>|<v><\/v>)?<\/c>/g, (_, about, formula) => `<c ${about.replace(/\st="[^"]*"/, '')} t="str">${formula}<v>${OPEN}</v></c>`)
    if (now !== was) { zip.file(f, now); any = true }
  }
  return any ? zip.generateAsync({ type: 'uint8array' }) : bytes
}

/** Opens a workbook of any kind. Macros in it are neither read nor run. */
async function bookOf(bytes, type, rows, stubs) {
  const all = await import('xlsx')
  const X = all.default ?? all // the part that knows dates is only in the whole of it
  const zip = type === 'xls' ? null : await openZip(bytes)
  if (type === 'ods' && zip.file('META-INF/manifest.xml') && /encryption-data/.test(await zip.file('META-INF/manifest.xml').async('string'))) no('locked-with-a-password')
  try { return { X, book: X.read(type === 'xlsx' ? await markOpen(zip, bytes) : bytes, { type: 'array', cellFormula: true, cellHTML: false, cellNF: true, sheetStubs: stubs, bookVBA: false, sheetRows: rows }) } } catch (e) { if (e instanceof Say) throw e; return no(/password|encrypt/i.test(String(e?.message)) ? 'locked-with-a-password' : 'cannot-be-opened') }
}
export async function sheetText(bytes, type, more = []) {
  const { X, book } = await bookOf(bytes, type, 20_000, true)
  const notes = [...more]
  const text = book.SheetNames.map((name, n) => {
    if (book.Workbook?.Sheets?.[n]?.Hidden) notes.push(`The sheet "${name}" is hidden.`)
    const s = book.Sheets[name]
    const rows = new Map()
    for (const [at, c] of Object.entries(s)) {
      if (at.startsWith('!') || c.v === undefined && !c.f) continue
      const { r } = X.utils.decode_cell(at)
      rows.set(r, [...(rows.get(r) ?? []), `${at}: ${c.v === OPEN ? '(not worked out yet)' : c.w ?? c.v ?? ''}${c.f ? ` (=${c.f})` : ''}`])
    }
    return `[sheet ${name}]\n${[...rows.values()].map((r) => r.join(' | ')).join('\n')}`
  }).join('\n\n')
  return { text, notes }
}

export async function sheetTables(bytes, type) {
  const { X, book } = await bookOf(bytes, type, 20_001, false)
  return book.SheetNames.map((name, n) => {
    const s = book.Sheets[name]
    if (!s['!ref']) return { name, rows: [], hidden: false }
    const end = X.utils.decode_range(s['!ref']).e
    const rows = Array.from({ length: Math.min(end.r + 1, 20_000) }, () => [])
    for (const [at, c] of Object.entries(s)) {
      if (at.startsWith('!')) continue
      const { r, c: col } = X.utils.decode_cell(at)
      if (r >= rows.length) continue
      while (rows[r].length < col) rows[r].push(null)
      rows[r][col] = valueOf(X, c)
    }
    return { name, rows, hidden: Boolean(book.Workbook?.Sheets?.[n]?.Hidden), more: end.r + 1 > 20_000 }
  })
}
function valueOf(X, c) {
  const plain = c.t === 'e' ? c.w ?? '#REF!' : c.t === 'n' && c.z && X.SSF.is_date(String(c.z)) ? dayOf(X, c.v) : c.v === OPEN ? null : c.v ?? null
  return c.f ? { formula: c.f, ...(plain === null ? {} : { value: plain }) } : plain
}
const two = (n) => String(n).padStart(2, '0')
const dayOf = (X, v) => { const d = X.SSF.parse_date_code(v); return d ? `${d.y}-${two(d.m)}-${two(d.d)}${d.H || d.M ? ` ${two(d.H)}:${two(d.M)}` : ''}` : v }

/** Tables of a Word file. A cell that goes over two columns fills both, so the columns stay in line. */
export function htmlTables(html) {
  const out = []
  let heading = ''
  for (const m of html.matchAll(/<h\d[^>]*>([^]*?)<\/h\d>|<table[^>]*>([^]*?)<\/table>/g)) {
    if (m[1] !== undefined) { heading = bare(m[1]); continue }
    const rows = [...m[2].matchAll(/<tr[^>]*>([^]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<t[dh]([^>]*)>([^]*?)<\/t[dh]>/g)].flatMap((c) => [bare(c[2]), ...Array(Math.min(50, Math.max(0, Number(/colspan="(\d+)"/.exec(c[1])?.[1] ?? 1) - 1))).fill(null)]))
    out.push({ name: heading ? `table ${out.length + 1} (${heading.slice(0, 80)})` : `table ${out.length + 1}`, rows })
  }
  return out
}

export function slideTables(xml, slide) {
  return [...xml.matchAll(/<a:tbl>([^]*?)<\/a:tbl>/g)].map((t, i) => ({
    name: `slide ${slide}${i > 0 ? `, table ${i + 1}` : ''}`,
    rows: [...t[1].matchAll(/<a:tr [^>]*>([^]*?)<\/a:tr>/g)].map((r) => [...r[1].matchAll(/<a:tc[ >]([^]*?)<\/a:tc>/g)].map((c) => c[1].split(/<\/a:p>/).map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((x) => unescape(x[1])).join('')).join('\n').trim())),
  }))
}

/** Values between commas, semicolons or tabs; a cell in quotes may hold them, and line breaks too. */
export function textTables(text) {
  const t = text.replace(/^\uFEFF/, '')
  const head = t.slice(0, 5000).split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 10)
  if (head.filter((l) => (l.match(/\|/g) ?? []).length >= 2).length >= 2) return pipeTables(t)
  const often = (d) => { const n = head.map((l) => l.replace(/"[^"]*"/g, '').split(d).length - 1); return n.length > 0 && n.every((x) => x > 0) ? Math.min(...n) : 0 }
  const by = ['\t', ';', ','].map((d) => [d, often(d)]).sort((a, b) => b[1] - a[1])[0]
  if (by[1] === 0) return pipeTables(t)
  const rows = [['']]
  let quoted = false
  for (let i = 0; i < t.length; i++) {
    const row = rows.at(-1)
    const c = t[i]
    if (quoted) { if (c !== '"') row[row.length - 1] += c; else if (t[i + 1] === '"') { row[row.length - 1] += '"'; i++ } else quoted = false }
    else if (c === '"' && row.at(-1).trim() === '') { quoted = true; row[row.length - 1] = '' }
    else if (c === by[0]) row.push('')
    else if (c === '\n') rows.push([''])
    else if (c !== '\r') row[row.length - 1] += c
  }
  return [{ name: 'table 1', rows: rows.map((r) => r.map((c) => c.trim())).filter((r, i, all) => i < all.length - 1 || r.some((c) => c !== '')) }]
}
export function pipeTables(text) {
  const out = []
  let rows = []
  const close = () => { if (rows.length > 1) out.push({ name: `table ${out.length + 1}`, rows }); rows = [] }
  for (const line of text.split(/\r?\n/)) {
    if ((line.match(/\|/g) ?? []).length === 0) { close(); continue }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
    if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells)
  }
  close()
  return out
}

/**
 * A PDF knows no tables, only words at places. Words that stand in the same columns over several lines are taken as one.
 * This can go wrong with cells that are joined, so whoever uses it is told.
 */
export function pdfTables(pages) {
  const out = []
  for (const [n, items] of pages.entries()) {
    const lines = []
    for (const i of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const l = lines.at(-1)
      if (l && Math.abs(l.y - i.y) < Math.max(2, i.h * 0.35)) l.items.push(i)
      else lines.push({ y: i.y, h: i.h, items: [i] })
    }
    const cut = lines.map((l) => ({ ...l, cells: cellsOf(l.items.sort((a, b) => a.x - b.x)) }))
    let from = 0
    while (from < cut.length) {
      if (cut[from].cells.length < 2) { from++; continue }
      const { rows, to } = grid(cut, from)
      const last = out.at(-1)
      // The same table goes on at the top of the next page.
      const same = last && last.page === n && from <= 3 && rows[0].length === last.rows[0].length
      if (same) { last.rows.push(...(rows[0].every((c, k) => c === last.rows[0][k]) ? rows.slice(1) : rows)); last.page = n + 1 }
      else if (rows.length >= 2) out.push({ name: `page ${n + 1}, table ${out.filter((t) => t.first === n + 1).length + 1}`, first: n + 1, page: n + 1, rows })
      from = to
    }
  }
  return out.map(({ name, rows }) => ({ name, rows }))
}
/** Pieces of text with hardly a gap between them are one cell. */
function cellsOf(items) {
  const out = []
  for (const i of items) {
    const l = out.at(-1)
    const gap = l ? i.x - l.to : 0
    if (l && gap < i.h * 0.9) { l.text += (gap > i.h * 0.15 && !/\s$/.test(l.text) ? ' ' : '') + i.text; l.to = Math.max(l.to, i.x + i.w) } else out.push({ text: i.text, x: i.x, to: i.x + i.w })
  }
  return out
}
function grid(lines, from) {
  let to = from + 1
  while (to < lines.length && lines[to - 1].y - lines[to].y < lines[to].h * 3.2 && (lines[to].cells.length >= 2 || (to + 1 < lines.length && lines[to + 1].cells.length >= 2) || lines[to - 1].y - lines[to].y < lines[to].h * 1.7)) to++
  const part = lines.slice(from, to)
  const most = Math.max(...part.map((l) => l.cells.length))
  // The columns come from the lines that are full: each one is as wide as its widest cell.
  const cols = []
  for (const l of part.filter((x) => x.cells.length === most)) l.cells.forEach((c, k) => { cols[k] = cols[k] ? { x: Math.min(cols[k].x, c.x), to: Math.max(cols[k].to, c.to) } : { x: c.x, to: c.to } })
  const rows = []
  for (const l of part) {
    const row = Array(most).fill('')
    for (const c of l.cells) {
      const far = cols.map((k) => Math.max(0, k.x - c.to, c.x - k.to) * 1000 + Math.abs((k.x + k.to) / 2 - (c.x + c.to) / 2))
      const k = far.indexOf(Math.min(...far))
      row[k] = `${row[k]} ${c.text}`.trim()
    }
    const prev = rows.at(-1)
    // A second line of the cell above: fewer cells, close by, and no figure that would make it a row of its own.
    if (prev && l.cells.length < most && l.cells.length <= 1 && prev.y - l.y < l.h * 1.7 && row.filter(Boolean).every((c) => !/\d/.test(c) || c.length > 12)) { row.forEach((c, k) => { if (c) prev.row[k] = `${prev.row[k]} ${c}`.trim() }); prev.y = l.y } else rows.push({ row, y: l.y })
  }
  return { rows: rows.map((r) => r.row), to }
}

/** Ends with a plain word when there is more than can be held. */
export function fits(tables) {
  return tables.reduce((n, t) => n + t.rows.reduce((m, r) => m + r.length, 0), 0) <= MAX_CELLS
}
