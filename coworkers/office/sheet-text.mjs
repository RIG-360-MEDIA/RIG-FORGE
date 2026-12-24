/** An Excel file as sheets and cells that know where they stand in their part. */
import { no, unesc } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'
import { at, colName, moved } from './sheet-shift.mjs'

const local = (n) => n.tag.slice(n.tag.indexOf(':') + 1)
/** The words of a text item, piece by piece. Reading aids for Japanese are no words of it. */
export function piecesOf(si) {
  const pieces = []
  let size = 0
  const add = (t) => { const text = si.tree.inside(t); pieces.push({ text, from: size, to: size + text.length, node: t, kind: 'words' }); size += text.length }
  for (const k of si.kids) { if (local(k) === 't') add(k); else if (local(k) === 'r') { const t = k.kids.find((x) => local(x) === 't'); if (t) add(t) } }
  return { text: pieces.map((p) => p.text).join(''), pieces }
}

class Sheet {
  constructor(book, about, path, text) {
    Object.assign(this, about)
    this.book = book
    this.path = path
    this.tree = treeOf(text)
    this.cuts = new Cuts(text)
    this.data = this.tree.root.child('x:sheetData') ?? no('cannot-be-opened')
    this.rows = new Map()
    this.cells = new Map()
    let r = 0
    for (const row of this.data.children('x:row')) {
      r = Number(row.attr('r') ?? r + 1)
      this.rows.set(r, row)
      let c = -1
      for (const cell of row.children('x:c')) {
        const place = cell.attr('r') ? at(cell.attr('r')) : { r, c: c + 1 }
        if (!place) no('cannot-be-opened')
        c = place.c
        this.cells.set(`${colName(c)}${r}`, { node: cell, r, c, ref: `${colName(c)}${r}` })
      }
    }
    // A formula for a whole column is written once, in its first cell; the others only point to it.
    const first = new Map()
    this.shared = new Map()
    for (const c of this.cells.values()) {
      const f = c.node.child('x:f')
      if (f?.attr('t') !== 'shared') continue
      const id = f.attr('si')
      this.shared.set(id, [...(this.shared.get(id) ?? []), c])
      if (!f.bare && !first.has(id)) first.set(id, { c, text: this.tree.inside(f) })
    }
    for (const [id, all] of this.shared) for (const c of all) { const m = first.get(id); if (m) c.formula = moved(m.text, c.r - m.c.r, c.c - m.c.c) }
    this.merges = [...(this.tree.root.child('x:mergeCells')?.children('x:mergeCell') ?? [])].flatMap((m) => { const [a, b] = (m.attr('ref') ?? '').split(':').map(at); return a && b ? [{ a, b }] : [] })
  }
  get last() { return Math.max(0, ...this.rows.keys()) }
  get wide() { let n = -1; for (const c of this.cells.values()) if (c.c > n && c.node.kids.length > 0) n = c.c; return n }
  joined(r, c) { return this.merges.find((m) => r >= m.a.r && r <= m.b.r && c >= m.a.c && c <= m.b.c) ?? null }
}

export async function openBook(parts) {
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'xl/workbook.xml'
  const text = await parts.text(main)
  if (!text) no('cannot-be-opened')
  const tree = treeOf(text)
  if (tree.root.name !== 'x:workbook') no('cannot-be-opened')
  const links = await parts.links(main)
  const byId = new Map(links.map((l) => [l.id, l]))
  const book = { parts, main, tree, links, cuts: new Cuts(text), sheets: [], part: (type) => links.find((l) => l.type === type)?.target ?? null }
  for (const s of tree.root.child('x:sheets')?.children('x:sheet') ?? []) {
    const link = byId.get(s.attr('r:id'))
    // Pages that hold only a chart have no cells.
    if (link?.type !== 'worksheet' || !link.target) continue
    const xml = await parts.text(link.target)
    if (!xml) no('cannot-be-opened')
    book.sheets.push(new Sheet(book, { name: s.attr('name') ?? '', hidden: (s.attr('state') ?? 'visible') !== 'visible' }, link.target, xml))
  }
  const strings = book.part('sharedStrings')
  book.strings = strings && await parts.text(strings) ? treeOf(await parts.text(strings)).root.children('x:si') : []
  const styles = book.part('styles')
  const sheet = styles && await parts.text(styles)
  book.formats = []
  book.locks = []
  if (sheet) {
    const root = treeOf(sheet).root
    const own = new Map((root.child('x:numFmts')?.children('x:numFmt') ?? []).map((f) => [f.attr('numFmtId'), f.attr('formatCode') ?? '']))
    for (const x of root.child('x:cellXfs')?.children('x:xf') ?? []) {
      book.formats.push({ id: Number(x.attr('numFmtId') ?? 0), code: own.get(x.attr('numFmtId')) ?? null })
      book.locks.push(x.child('x:protection')?.attr('locked') !== '0')
    }
  }
  return book
}
const DAYS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57])
/** What a cell is made to show: a day, words, or anything. */
export function kindOf(book, node) {
  const f = book.formats[Number(node?.attr('s') ?? 0)]
  if (!f) return 'any'
  if (f.id === 49 || f.code === '@') return 'words'
  if (DAYS.has(f.id) || (f.code && /[dy]/i.test(f.code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')))) return 'day'
  return f.id === 0 ? 'any' : 'figure'
}
const dayOf = (n) => new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 10)
/** What stands in a cell: { formula?, value, text } as a person would read it. */
export function holds(book, cell) {
  if (!cell) return { value: null, text: '' }
  const { node } = cell
  const type = node.attr('t') ?? 'n'
  const f = node.child('x:f')
  const v = node.child('x:v')
  const formula = f ? formulaOf(cell) : undefined
  let value = null
  if (type === 'inlineStr') value = node.child('x:is') ? piecesOf(node.child('x:is')).text : null
  else if (v) { const raw = node.tree.inside(v); value = type === 's' ? piecesOf(book.strings[Number(raw)] ?? no('cannot-be-opened')).text : type === 'b' ? raw === '1' : type === 'str' || type === 'e' || type === 'd' ? raw : raw === '' ? null : Number(raw) }
  const shown = value === null ? '' : typeof value === 'number' && kindOf(book, node) === 'day' && value > 0 && value < 2_958_466 ? dayOf(value) : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value)
  return { ...(formula === undefined ? {} : { formula }), value, text: formula === undefined ? shown : `${shown}${shown ? ' ' : ''}(=${formula})` }
}
/** The formula of a cell. One that is shared with the cells below is written only once in the file; see `sharedOf`. */
export function formulaOf(cell) {
  const f = cell.node.child('x:f')
  if (!f) return null
  return cell.formula ?? unesc(f.tree.text.slice(f.open, f.close))
}
