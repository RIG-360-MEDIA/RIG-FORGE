/**
 * Changes named cells and rows of an Excel file and leaves all the rest as it was: looks, joined cells, hidden sheets,
 * print settings, charts. Everything is found in the file as it came and written in one go: all of it or nothing.
 */
import { esc, no, short } from './parts.mjs'
import { blanksInText, numbered, pick } from './word-blanks.mjs'
import { findWords, sameWords } from './word-words.mjs'
import { at, colName, mapRefs, ref, Rows } from './sheet-shift.mjs'
import { holds, kindOf, piecesOf } from './sheet-text.mjs'
import { dropCalcList, headsOfTables, shiftOthers, shiftSheet } from './sheet-move.mjs'

/** Formulas that fetch, start or reach outside the file. */
export const OUTSIDE = /\b(WEBSERVICE|FILTERXML|HYPERLINK|IMAGE|RTD|CALL|REGISTER(\.ID)?|EXEC|DDE\w*|IMPORT\w+|SQL\.REQUEST|STOCKHISTORY|PY|COPILOT)\s*\(|\||\[|!\s*['"]?\w:\\|\\\\/i
const FIGURE = /^\s*(?:₹|Rs\.?|INR)?\s*-?\d[\d,]*(?:\.\d+)?\s*$/i
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const dayNumber = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 86_400_000) + 25569

/** A given value as it is kept in a cell. Words that are plainly a figure become one where figures stand, or no sum would count them. */
function kept(book, given, node, was) {
  if (typeof given === 'number' || typeof given === 'boolean' || given === null) return given
  const text = String(given)
  if (text.startsWith('=')) { const formula = text.slice(1).trim(); if (OUTSIDE.test(formula)) no('formula-reaches-outside'); return { formula } }
  const kind = kindOf(book, node)
  if (kind === 'words') return text
  if (kind === 'day') { const m = DAY.exec(text.trim()) ?? null; const n = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim()); if (m) return dayNumber(+m[1], +m[2], +m[3]); if (n && +n[2] <= 12) return dayNumber(+n[3], +n[2], +n[1]) }
  if (FIGURE.test(text) && (kind === 'figure' || typeof was === 'number')) return Number(text.replace(/₹|Rs\.?|INR|[,\s]/gi, ''))
  return text
}
/** A cell as it is written in the file. Its look (`s`) stays. */
function cellXml(w, place, style, value) {
  const head = `<${w('x:c')} r="${place}"${style === null ? '' : ` s="${style}"`}`
  if (value === null || value === '') return `${head}/>`
  if (typeof value === 'number') return `${head}><${w('x:v')}>${value}</${w('x:v')}></${w('x:c')}>`
  if (typeof value === 'boolean') return `${head} t="b"><${w('x:v')}>${value ? 1 : 0}</${w('x:v')}></${w('x:c')}>`
  // Without an answer: it is worked out afterwards, see `answers`.
  if (typeof value === 'object') return `${head}><${w('x:f')}>${esc(value.formula)}</${w('x:f')}></${w('x:c')}>`
  return `${head} t="inlineStr"><${w('x:is')}><${w('x:t')} xml:space="preserve">${esc(value)}</${w('x:t')}></${w('x:is')}></${w('x:c')}>`
}

export class SheetWork {
  constructor(book) { this.book = book; this.changed = []; this.notes = []; this.values = new Map(); this.moves = new Map(); this.fresh = new Map(); this.words_ = new Map(); this.sized = [] }

  /** `spot`: a cell whose row may move, so that the place told is the place in the new file. */
  tell(place, was, now, spot) { this.changed.push({ place, was: short(was, 300), now: short(now, 300), ...(spot ? { spot } : {}) }) }
  sheet(name) {
    const all = this.book.sheets
    const s = all.find((x) => x.name === name) ?? all.find((x) => sameWords(x.name, name)) ?? (name === '' && all.length === 1 ? all[0] : null)
    return s ?? no(`no-such-sheet: ${short(name, 40)}. Sheets: ${all.map((x) => x.name).slice(0, 12).join('; ')}`)
  }
  /** "BOQ!E7"; without a sheet only when there is one alone. */
  spot(place) {
    const m = /^(?:(.*)!)?\s*(\$?[A-Za-z]{1,3}\$?\d{1,7})\s*$/.exec(String(place)) ?? no(`no-such-place: ${short(place, 40)}`)
    const s = this.sheet((m[1] ?? '').replace(/^'|'$/g, '').replace(/''/g, "'"))
    return { s, ...at(m[2]) }
  }
  name(s, r, c) { return `${s.name}!${ref(r, c)}` }
  mapOf(s) { if (!this.moves.has(s)) this.moves.set(s, new Rows()); return this.moves.get(s) }

  set({ place, now, replace_formula: over }) {
    const { s, r, c } = this.spot(place)
    const j = s.joined(r, c)
    if (j && (j.a.r !== r || j.a.c !== c)) no(`inside-a-joined-cell: ${this.name(s, r, c)} belongs to ${this.name(s, j.a.r, j.a.c)}`)
    const key = `${s.name}!${ref(r, c)}`
    if (this.values.has(key)) no(`two-changes-at-one-place: ${key}`)
    const cell = s.cells.get(ref(r, c))
    const was = holds(this.book, cell)
    const f = cell?.node.child('x:f')
    if (f && ['array', 'dataTable'].includes(f.attr('t') ?? '')) no(`this-cell-holds-a-formula: ${key}`)
    const value = kept(this.book, now, cell?.node ?? s.rows.get(r), was.value)
    if (was.formula !== undefined && !(value && typeof value === 'object') && over !== true) no(`this-cell-holds-a-formula: ${key} (=${short(was.formula, 60)})`)
    if (s.tree.root.child('x:sheetProtection')?.attr('sheet') && this.book.locks[Number(cell?.node.attr('s') ?? 0)] !== false) this.notes.push(`${key} is a cell that the maker of the file has locked`)
    this.values.set(key, { s, r, c, cell, value })
    this.tell(key, was.text, value === null ? '' : typeof value === 'object' ? `=${value.formula}` : kindOf(this.book, cell?.node) === 'day' ? String(now) : String(value), { s, r, c })
  }
  words({ was, now, place, all }) {
    const only = place && place.includes('!') && !place.endsWith('!') ? this.spot(place) : null
    const sheets = only ? [only.s] : place ? [this.sheet(place.replace(/!$/, ''))] : this.book.sheets
    const hits = []
    for (const s of sheets) for (const cell of only ? [s.cells.get(ref(only.r, only.c))].filter(Boolean) : s.cells.values()) {
      if (cell.node.child('x:f')) continue
      const type = cell.node.attr('t')
      const si = type === 's' ? this.book.strings[Number(s.tree.inside(cell.node.child('x:v') ?? no('cannot-be-opened')))] : type === 'inlineStr' ? cell.node.child('x:is') : null
      if (!si) { const v = holds(this.book, cell); if (v.value !== null && findWords(v.text, was).length > 0 && sameWords(v.text, was)) hits.push({ s, cell, whole: true }); continue }
      for (const h of findWords(piecesOf(si).text, was)) hits.push({ s, cell, si, ...h })
    }
    const where = [...new Set(hits.map((h) => this.name(h.s, h.cell.r, h.cell.c)))]
    if (hits.length === 0) no(`not-found-in-the-file: "${short(was, 100)}"${place ? ` in ${short(place, 40)}` : ''}`)
    if (hits.length > 1 && !all) no(`stands-more-than-once: "${short(was, 100)}" stands ${hits.length} times: ${where.slice(0, 12).join(', ')}`)
    for (const h of hits) {
      const key = this.name(h.s, h.cell.r, h.cell.c)
      if (h.whole) { this.set({ place: key, now }); continue }
      if (this.values.has(key)) no(`two-changes-at-one-place: ${key}`)
      this.words_.set(key, { ...h, said: piecesOf(h.si).text, list: [...(this.words_.get(key)?.list ?? []), { from: h.from, to: h.to, text: now }] })
      this.tell(key, piecesOf(h.si).text.slice(h.from, h.to), now, { s: h.s, r: h.cell.r, c: h.cell.c })
    }
  }
  'add-rows'({ table, after, rows }) {
    const s = this.sheet(table.replace(/!$/, ''))
    if (after < 1 || after > s.last) no(`no-such-row: ${s.name} has ${s.last} rows`)
    const model = this.modelRow(s, after)
    const own = [...s.cells.values()].filter((c) => c.r === model).sort((a, b) => a.c - b.c)
    const first = own.find((c) => c.node.kids.length > 0)?.c ?? own[0]?.c ?? 0
    const map = this.mapOf(s)
    map.insert(after, rows.length)
    const flat = s.merges.filter((m) => m.a.r === model && m.b.r === model)
    rows.forEach((given, i) => {
      const cells = new Map(own.map((c) => [c.c, { style: c.node.attr('s'), formula: c.node.child('x:f') && !['array', 'dataTable'].includes(c.node.child('x:f').attr('t') ?? '') ? holds(this.book, c).formula : undefined, cell: c }]))
      given.forEach((v, k) => {
        const c = first + k
        const had = cells.get(c) ?? { style: null }
        const value = kept(this.book, v, had.cell?.node, had.cell ? holds(this.book, had.cell).value : null)
        if (value === null || value === '') return
        if (flat.some((m) => c > m.a.c && c <= m.b.c)) no(`inside-a-joined-cell: column ${colName(c)} of ${s.name}`)
        cells.set(c, { ...had, value })
      })
      this.fresh.set(s, [...(this.fresh.get(s) ?? []), { after, i, model, cells, flat }])
    })
  }
  /** The row whose look and formulas the new ones take: the one above, but not the heads of the table. */
  modelRow(s, after) {
    const figures = (r) => [...s.cells.values()].filter((c) => c.r === r && (c.node.child('x:f') || typeof holds(this.book, c).value === 'number')).length
    return figures(after) === 0 && figures(after + 1) > 0 ? after + 1 : s.rows.has(after) ? after : after + 1
  }
  'remove-rows'({ table, from, to }) {
    const s = this.sheet(table.replace(/!$/, ''))
    if (from < 1 || to < from || to > s.last) no(`no-such-row: ${s.name} has ${s.last} rows`)
    const map = this.mapOf(s)
    for (let r = from; r <= to; r++) {
      map.gone.add(r)
      const cells = [...s.cells.values()].filter((c) => c.r === r)
      this.tell(`${s.name}, row ${r}`, cells.map((c) => holds(this.book, c).text).filter(Boolean).join(' | '), '')
    }
  }

  /** `values`: { blank, value }, see `blanksOfBook`. */
  fill(values) {
    const all = blanksOfBook(this.book)
    const done = new Set()
    for (const { blank, value } of values) {
      const b = pick(all, blank, sameWords)
      if (done.has(b)) no(`two-changes-at-one-place: ${b.id}`)
      done.add(b)
      for (const x of b.spots) {
        const key = this.name(x.s, x.r, x.c)
        if (x.whole) { this.set({ place: key, now: value }); continue }
        const cell = x.s.cells.get(ref(x.r, x.c))
        if (this.values.has(key)) no(`two-changes-at-one-place: ${key}`)
        const si = cell.node.attr('t') === 's' ? this.book.strings[Number(x.s.tree.inside(cell.node.child('x:v')))] : cell.node.child('x:is')
        this.words_.set(key, { s: x.s, cell, si, said: piecesOf(si).text, list: [...(this.words_.get(key)?.list ?? []), { from: x.from, to: x.to, text: String(value) }] })
        this.tell(key, `${b.id} ${b.label}`.trim(), String(value), { s: x.s, r: x.r, c: x.c })
      }
    }
    this.left = all.filter((b) => !done.has(b)).map((b) => ({ id: b.id, label: b.label, place: b.place }))
  }

  /** Writes everything. Values first (in the places of the old file), then the rows move. */
  async finish() {
    const { book } = this
    for (const [key, { s, r, c, cell, value }] of this.values) {
      if (this.moves.get(s)?.gone.has(r)) no(`two-changes-at-one-place: ${key}`)
      this.unshare(s, cell)
      s.wrote = [...(s.wrote ?? []), { r, c, cell, value }]
    }
    for (const [key, h] of this.words_) { if (this.values.has(key) || this.moves.get(h.s)?.gone.has(h.cell.r)) no(`two-changes-at-one-place: ${key}`); h.s.wrote = [...(h.s.wrote ?? []), { r: h.cell.r, c: h.cell.c, cell: h.cell, words: h }] }
    for (const [s, map] of this.moves) this.ends(s, map)
    for (const s of book.sheets) if (s.wrote || this.moves.get(s)?.any) shiftSheet(this, s, this.moves.get(s) ?? new Rows(), { cellXml, wordsXml })
    if ([...this.moves.values()].some((m) => m.any)) await shiftOthers(this)
    await headsOfTables(this)
    await dropCalcList(this)
    this.changed = this.changed.map(({ spot, ...x }) => (spot ? { ...x, place: this.name(spot.s, (this.moves.get(spot.s) ?? new Rows()).to(spot.r), spot.c) } : x))
    for (const [s, list] of this.fresh) for (const f of list) this.tell(`${s.name}, new row ${this.moves.get(s).to(f.after) + f.i + 1}`, '', [...f.cells].sort((a, b) => a[0] - b[0]).map(([, x]) => x.shown).join(' | '))
    for (const s of book.sheets) if (s.cuts.any) book.parts.put(s.path, s.cuts.done())
    if (book.cuts.any) book.parts.put(book.main, book.cuts.done())
  }
  /** Where areas end already, so that rows between two areas are not counted twice. */
  ends(s, map) {
    for (const x of this.book.sheets) for (const c of x.cells.values()) {
      const f = holds(this.book, c).formula
      if (f) mapRefs(f, ({ sheet, b }) => { if (b && (sheet ?? x.name).toLowerCase() === s.name.toLowerCase()) map.ends.add(b.r); return null })
    }
  }
  /** A cell that leaves a formula it shares with others: then each of them gets its own. */
  unshare(s, cell) {
    const f = cell?.node.child('x:f')
    if (f?.attr('t') === 'shared') s.alone = new Set([...(s.alone ?? []), f.attr('si')])
  }
}
/** Blanks of a sheet: {{names}} and gaps in cells, and an empty cell right of words that end with a colon. */
export function blanksOfBook(book) {
  const found = []
  for (const s of book.sheets) for (const cell of [...s.cells.values()].sort((a, b) => a.r - b.r || a.c - b.c)) {
    if (cell.node.child('x:f') || !['s', 'inlineStr'].includes(cell.node.attr('t') ?? '')) continue
    const { text } = holds(book, cell)
    const place = `${s.name}!${cell.ref}`
    const here = blanksInText(text)
    for (const b of here) found.push({ ...b, s, r: cell.r, c: cell.c, place, whole: here.length === 1 && text.trim() === text.slice(b.from, b.to) })
    if (here.length > 0 || !/\p{L}[^:]*:\s*-?\s*$/u.test(text)) continue
    const c = (s.joined(cell.r, cell.c)?.b.c ?? cell.c) + 1
    const next = s.cells.get(ref(cell.r, c))
    const j = s.joined(cell.r, c)
    if (holds(book, next).text === '' && !next?.node.child('x:f') && (!j || (j.a.r === cell.r && j.a.c === c))) found.push({ kind: 'cell', name: '', label: text.replace(/[\s:-]+$/, '').replace(/\s+/g, ' ').slice(-80), s, r: cell.r, c, place: `${s.name}!${ref(cell.r, c)}`, whole: true })
  }
  return numbered(found)
}
/** Words changed inside a cell; the different looks of its pieces stay. */
function wordsXml(w, place, style, h) {
  const { pieces } = piecesOf(h.si)
  const source = h.si.tree.text
  let out = ''
  let pos = h.si.open
  const edits = [...h.list].sort((a, b) => a.from - b.from)
  for (const p of pieces) {
    let text = ''
    let k = p.from
    for (const e of edits) {
      if (e.to <= p.from || e.from >= p.to) continue
      if (e.from > k) text += p.text.slice(k - p.from, e.from - p.from)
      if (e.from >= p.from) text += e.text
      k = Math.min(p.to, e.to)
    }
    text += p.text.slice(k - p.from)
    out += `${source.slice(pos, p.node.from)}<${w('x:t')} xml:space="preserve">${esc(text)}</${w('x:t')}>`
    pos = p.node.to
  }
  out += source.slice(pos, h.si.close)
  return `<${w('x:c')} r="${place}"${style === null ? '' : ` s="${style}"`} t="inlineStr"><${w('x:is')}>${out}</${w('x:is')}></${w('x:c')}>`
}

export const SHEET_CHANGES = ['words', 'set', 'add-rows', 'remove-rows']
export async function changeBook(book, changes) {
  const w = new SheetWork(book)
  for (const c of changes) { if (!SHEET_CHANGES.includes(c.do)) no(`not-in-this-kind-of-file: ${c.do}`); w[c.do](c) }
  await w.finish()
  return w
}
