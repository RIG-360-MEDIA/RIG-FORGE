/**
 * After a change the answers of formulas that look at changed cells are old. Here it is found which ones, and the new
 * answers (worked out by lib/coworkers/sheet-math.ts) are written in, also into the figures that charts keep.
 */
import { esc, Parts } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'
import { at, colName, mapRefs, ref, spanOf } from './sheet-shift.mjs'
import { holds, openBook } from './sheet-text.mjs'

const MOST_ROUNDS = 40

/** Names and tables of the file in the words that every formula reader knows: SUM(Items[Amount]) is SUM('BOQ'!F5:F9). */
async function plainNames(book) {
  const names = new Map()
  const quoted = (s) => `'${s.replace(/'/g, "''")}'`
  for (const n of book.tree.root.child('x:definedNames')?.children('x:definedName') ?? []) if (/^[^#(]+![$A-Z0-9:]+$/i.test(book.tree.inside(n)) && !(n.attr('name') ?? '').startsWith('_xlnm')) names.set((n.attr('name') ?? '').toLowerCase(), book.tree.inside(n))
  const tables = new Map()
  for (const s of book.sheets) for (const l of await book.parts.links(s.path)) {
    if (l.type !== 'table' || !l.target || !book.parts.has(l.target)) continue
    const { root } = treeOf(await book.parts.text(l.target))
    const area = spanOf(root.attr('ref') ?? '')
    if (area) tables.set((root.attr('displayName') ?? root.attr('name') ?? '').toLowerCase(), { s, from: area.a.r + (root.attr('headerRowCount') === '0' ? 0 : 1), to: area.b.r - Number(root.attr('totalsRowCount') ?? 0), c: area.a.c, columns: root.child('x:tableColumns')?.children('x:tableColumn').map((c) => (c.attr('name') ?? '').toLowerCase()) ?? [] })
  }
  return (formula, sheet, row) => {
    if (names.size === 0 && tables.size === 0) return formula
    const inTable = [...tables].find(([, t]) => t.s === sheet && row >= t.from && row <= t.to)?.[0] ?? ''
    return formula.split(/("(?:[^"]|"")*")/).map((part, i) => (i % 2 ? part : part
      .replace(/([\p{L}_][\p{L}\p{M}\p{N}_.]*)?\[(?:\[#This Row\],\s*\[([^\][]+)\]|@\[?([^\][]+)\]?|\[?([^\][#@]+)\]?)\]/giu, (all, name, here, here2, whole) => {
        const t = tables.get((name ?? inTable).toLowerCase())
        const k = t?.columns.indexOf((here ?? here2 ?? whole).trim().toLowerCase()) ?? -1
        if (k < 0) return all
        const c = colName(t.c + k)
        return `${quoted(t.s.name)}!${whole ? `${c}${t.from}:${c}${t.to}` : `${c}${row}`}`
      })
      .replace(/(?<![\p{L}\p{N}_.!'$])[\p{L}_][\p{L}\p{M}\p{N}_.]*(?![\p{L}\p{N}_.(!'])/gu, (word) => names.get(word.toLowerCase()) ?? word))).join('')
  }
}

/** The file after the change, for working out: formulas that are old as formulas, all others as the figures they show. */
export async function toWorkOut(parts, changed) {
  const book = await openBook(parts)
  const plain = await plainNames(book)
  const old = new Set()
  const byName = new Map(book.sheets.map((s) => [s.name.toLowerCase(), s]))
  const cols = new Map(book.sheets.map((s) => [s, new Map()]))
  const mark = (s, r, c) => { const key = `${s.name}!${ref(r, c)}`; if (old.has(key)) return false; old.add(key); const m = cols.get(s); if (!m.has(c)) m.set(c, new Set()); m.get(c).add(r); return true }
  for (const place of changed) { const i = place.lastIndexOf('!'); const s = byName.get(place.slice(0, i).toLowerCase()); const x = at(place.slice(i + 1)); if (s && x) mark(s, x.r, x.c) }
  const formulas = book.sheets.flatMap((s) => [...s.cells.values()].flatMap((cell) => {
    const h = holds(book, cell)
    if (h.formula === undefined) return []
    const formula = plain(h.formula, s, cell.r)
    const looks = []
    mapRefs(formula, ({ sheet, a, b }) => { const t = sheet === null ? s : byName.get(sheet.toLowerCase()); if (t) looks.push({ s: t, a, b: b ?? a }); return null })
    if (h.value === null || cell.node.child('x:v') === null) mark(s, cell.r, cell.c)
    // Whole columns are not in the list above, and what these two look at cannot be seen from outside.
    const open = /\b(?:INDIRECT|OFFSET)\s*\(|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?!\d)|\[/i.test(formula)
    return [{ s, cell, formula, looks, open }]
  }))
  const touches = (l) => {
    const m = cols.get(l.s)
    const [c1, c2, r1, r2] = [Math.min(l.a.c, l.b.c), Math.max(l.a.c, l.b.c), Math.min(l.a.r, l.b.r), Math.max(l.a.r, l.b.r)]
    for (const [c, rows] of m) { if (c < c1 || c > c2) continue; if (rows.size < r2 - r1) { for (const r of rows) if (r >= r1 && r <= r2) return true } else for (let r = r1; r <= r2; r++) if (rows.has(r)) return true }
    return false
  }
  for (let round = 0, more = old.size > 0; more; round++) {
    more = false
    for (const f of formulas) if (!old.has(`${f.s.name}!${f.cell.ref}`) && (round > MOST_ROUNDS || f.open || f.looks.some(touches))) { mark(f.s, f.cell.r, f.cell.c); more = true }
  }
  const byCell = new Map(formulas.map((f) => [f.cell, f]))
  const sheets = book.sheets.map((s) => {
    const rows = Array.from({ length: Math.min(s.last, 20_000) }, () => [])
    for (const cell of s.cells.values()) {
      if (cell.r > rows.length) continue
      const row = rows[cell.r - 1]
      while (row.length < cell.c) row.push(null)
      const f = byCell.get(cell)
      row[cell.c] = f && old.has(`${s.name}!${cell.ref}`) ? { formula: f.formula } : holds(book, cell).value
    }
    return { name: s.name, rows }
  })
  return { sheets, old: formulas.filter((f) => old.has(`${f.s.name}!${f.cell.ref}`)).map((f) => ({ sheet: f.s.name, r: f.cell.r - 1, c: f.cell.c })) }
}

/** `answers`: { sheet, r, c, value }; without a value nobody could work it out here, and Excel does it on opening. */
export async function putAnswers(bytes, answers) {
  const parts = await Parts.open(bytes)
  const book = await openBook(parts)
  for (const a of answers) {
    const s = book.sheets.find((x) => x.name === a.sheet)
    const cell = s?.cells.get(ref(a.r + 1, a.c))
    if (!cell) continue
    const { node } = cell
    const w = s.tree.write
    const type = typeof a.value === 'string' ? (/^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!)$/.test(a.value) ? 'e' : 'str') : typeof a.value === 'boolean' ? 'b' : null
    const t = node.attrs().get('t')
    if (t && t.value !== type) { if (type) s.cuts.put(t.from, t.to, type); else s.cuts.put(t.whole[0], t.whole[1], '') } else if (!t && type) s.cuts.attr(node, 't', type)
    const v = node.child('x:v')
    const text = a.value === undefined || a.value === null ? '' : `<${w('x:v')}>${esc(typeof a.value === 'boolean' ? (a.value ? 1 : 0) : a.value)}</${w('x:v')}>`
    if (v) s.cuts.put(v.from, v.to, text)
    else { const f = node.child('x:f'); s.cuts.put(f.to, f.to, text) }
  }
  for (const s of book.sheets) if (s.cuts.any) parts.put(s.path, s.cuts.done())
  if (answers.some((a) => a.value === undefined)) {
    const calc = book.tree.root.child('x:calcPr')
    if (calc) book.cuts.attr(calc, 'fullCalcOnLoad', '1')
    // After it only few things may come; the names stand right before it.
    else { const before = [...book.tree.root.kids].reverse().find((k) => ['x:definedNames', 'x:externalReferences', 'x:functionGroups', 'x:sheets'].includes(k.name)); book.cuts.put(before.to, before.to, `<${book.tree.write('x:calcPr')} fullCalcOnLoad="1"/>`) }
    parts.put(book.main, book.cuts.done())
  }
  await chartFigures(parts)
  return parts.bytes()
}

/** Charts keep a copy of the figures they draw, for programs that do not open the sheet. */
async function chartFigures(parts) {
  const charts = parts.names().filter((n) => /^xl\/charts\/chart[^/]*\.xml$/i.test(n))
  if (charts.length === 0) return
  const book = await openBook(parts)
  for (const name of charts) {
    const tree = treeOf(await parts.text(name))
    const cuts = new Cuts(tree.text)
    const w = tree.write
    for (const kind of ['c:numRef', 'c:strRef']) for (const n of tree.top.all(kind)) {
      const f = n.child('c:f')
      const cache = n.child(kind === 'c:numRef' ? 'c:numCache' : 'c:strCache')
      if (!f || !cache) continue
      const areas = []
      mapRefs(tree.inside(f), (x) => { areas.push(x); return null })
      const s = areas.length === 1 && book.sheets.find((x) => x.name.toLowerCase() === (areas[0].sheet ?? '').toLowerCase())
      if (!s) continue
      const [{ a, b }] = areas
      const list = []
      for (let r = a.r; r <= Math.min((b ?? a).r, a.r + 5000); r++) for (let c = a.c; c <= Math.min((b ?? a).c, a.c + 200); c++) { const h = holds(book, s.cells.get(ref(r, c))); list.push(kind === 'c:numRef' ? (typeof h.value === 'number' ? h.value : null) : h.value === null ? null : h.formula === undefined ? h.text : String(h.value)) }
      const had = new Map(cache.children('c:pt').map((p) => [Number(p.attr('idx')), tree.inside(p.child('c:v'))]))
      const count = cache.child('c:ptCount')
      const same = Number(count?.attr('val')) === list.length && list.every((v, i) => (v === null ? !had.has(i) : had.has(i) && (typeof v === 'number' ? Number(had.get(i)) === v : had.get(i) === v)))
      if (same) continue
      const first = count ?? cache.child('c:pt')
      const from = first?.from ?? cache.close
      const last = cache.children('c:pt').at(-1) ?? count
      if (cache.bare) continue
      cuts.put(from, last?.to ?? from, `<${w('c:ptCount')} val="${list.length}"/>${list.map((v, i) => (v === null ? '' : `<${w('c:pt')} idx="${i}"><${w('c:v')}>${esc(v)}</${w('c:v')}></${w('c:pt')}>`)).join('')}`)
    }
    if (cuts.any) parts.put(name, cuts.done())
  }
}
