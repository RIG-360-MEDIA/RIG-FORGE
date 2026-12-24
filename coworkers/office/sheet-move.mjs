/** Writes changed cells into a sheet and lets everything that names a cell follow when rows are put in or taken out. */
import { esc, no, unesc } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'
import { colName, mapRefs, ref, Rows, shiftFormula, shiftPlaces, spanOf } from './sheet-shift.mjs'
import { holds } from './sheet-text.mjs'

const local = (n) => n.tag.slice(n.tag.indexOf(':') + 1)
const attrs = (given, change) => { let out = given; for (const [k, v] of Object.entries(change)) { const is = new RegExp(`(\\s)${k}\\s*=\\s*(?:"[^"]*"|'[^']*')`); out = v === null ? out.replace(is, '') : is.test(out) ? out.replace(is, `$1${k}="${v}"`) : ` ${k}="${v}"${out}` } return out }

/** What a formula says after all rows of all sheets have moved. */
function follow(work, formula, home, row, lost, sized) {
  let out = formula
  for (const [s, rows] of work.moves) if (rows.any) out = shiftFormula(out, { sheet: s.name, home, row, rows, lost, sized })
  return out
}

export function shiftSheet(work, s, rows, { cellXml, wordsXml }) {
  const { book } = work
  const w = s.tree.write
  const text = s.tree.text
  const wrote = new Map()
  for (const x of s.wrote ?? []) wrote.set(x.r, new Map([...(wrote.get(x.r) ?? []), [x.c, x]]))
  const lostAt = (cell) => (gone) => no(`other-cells-count-on-this: ${s.name}!${ref(cell.r, cell.c)} uses ${gone}`)
  const now = new Map()
  for (const cell of s.cells.values()) {
    if (rows.gone.has(cell.r) || !cell.node.child('x:f')) continue
    const was = holds(book, cell).formula
    now.set(cell, wrote.get(cell.r)?.has(cell.c) || was === '' ? was : follow(work, was, s.name, cell.r, lostAt(cell), () => work.sized.push(`${s.name}!${ref(rows.to(cell.r), cell.c)}`)))
  }
  // Cells that share one formula go their own ways as soon as one of them moves or says something else.
  const alone = new Set(s.alone ?? [])
  for (const [id, all] of s.shared) if (all.some((c) => rows.gone.has(c.r) || rows.to(c.r) !== c.r || (now.has(c) && now.get(c) !== c.formula))) alone.add(id)
  const cellNow = (cell) => {
    const { node, r, c } = cell
    const to = rows.to(r)
    const f = node.child('x:f')
    const shared = f?.attr('t') === 'shared' && alone.has(f.attr('si'))
    const said = f && now.get(cell)
    const area = f?.attr('ref') && !shared && f.attr('t') !== 'shared' ? spanOf(f.attr('ref')) : null
    const place = area ? rows.area(area.a.r, area.b.r, false) : null
    if (area && (!place || place.b - place.a !== area.b.r - area.a.r)) no(`inside-a-formula-over-many-cells: ${s.name}!${f.attr('ref')}`)
    if (to === r && node.attr('r') && !shared && (!f || said === holds(book, cell).formula)) return text.slice(node.from, node.to)
    const inside = node.kids.map((k) => {
      if (k !== f) return text.slice(k.from, k.to)
      if (said === '' && !shared) return text.slice(k.from, k.to)
      const given = shared ? attrs(attrs(attrs(f.given, { t: null }), { si: null }), { ref: null }) : area ? attrs(f.given, { ref: `${ref(place.a, area.a.c)}:${ref(place.b, area.b.c)}` }) : f.given
      return `<${f.tag}${given}>${esc(said)}</${f.tag}>`
    }).join('')
    const head = `<${node.tag}${attrs(node.given, { r: ref(to, c) })}`
    return node.kids.length === 0 ? `${head}/>` : `${head}>${inside}</${node.tag}>`
  }
  const made = []
  const byRow = new Map()
  for (const c of s.cells.values()) byRow.set(c.r, [...(byRow.get(c.r) ?? []), c])
  const written = (x, r) => { const style = x.cell?.node.attr('s') ?? null; return x.words ? wordsXml(w, ref(r, x.c), style, x.words) : cellXml(w, ref(r, x.c), style, x.value && typeof x.value === 'object' ? { formula: follow(work, x.value.formula, s.name, x.r, () => no(`other-cells-count-on-this: ${s.name}!${ref(x.r, x.c)}`)) } : x.value) }
  for (const [r, node] of s.rows) {
    if (rows.gone.has(r)) { s.cuts.put(node.from, node.to, ''); continue }
    const to = rows.to(r)
    const mine = wrote.get(r)
    wrote.delete(r)
    const cells = (byRow.get(r) ?? []).map((c) => [c.c, mine?.has(c.c) ? written(mine.get(c.c), to) : cellNow(c)])
    const added = [...(mine ?? [])].filter(([c]) => !cells.some(([x]) => x === c))
    if (to === r && !mine && node.attr('r') && (byRow.get(r) ?? []).every((c, i) => cells[i][1] === text.slice(c.node.from, c.node.to))) continue
    const all = [...cells, ...added.map(([c, x]) => [c, written(x, to)])].sort((a, b) => a[0] - b[0]).map(([, x]) => x).join('')
    const rest = node.kids.filter((k) => k.name !== 'x:c').map((k) => text.slice(k.from, k.to)).join('')
    s.cuts.put(node.from, node.to, `<${node.tag}${attrs(added.length > 0 ? attrs(node.given, { spans: null }) : node.given, { r: to })}>${all}${rest}</${node.tag}>`)
  }
  for (const [r, cells] of wrote) made.push({ old: r, r: rows.to(r), xml: `<${w('x:row')} r="${rows.to(r)}">${[...cells].sort((a, b) => a[0] - b[0]).map(([, x]) => written(x, rows.to(r))).join('')}</${w('x:row')}>` })
  const flat = []
  for (const f of work.fresh.get(s) ?? []) {
    if (rows.gone.has(f.after)) no(`two-changes-at-one-place: ${s.name}, row ${f.after}`)
    const r = rows.to(f.after) + f.i + 1
    const given = s.rows.get(f.model)?.given ?? ''
    const cells = [...f.cells].sort((a, b) => a[0] - b[0]).map(([c, x]) => {
      const value = x.value !== undefined ? x.value : x.formula === undefined ? null : { formula: likeAbove(work, x.formula, s, f.model, r) }
      x.shown = value && typeof value === 'object' ? `=${value.formula}` : value === null ? '' : String(value)
      return cellXml(w, ref(r, c), x.style, value)
    })
    made.push({ old: f.after + 0.5, r, xml: `<${w('x:row')}${attrs(attrs(given, { spans: null }), { r })}>${cells.join('')}</${w('x:row')}>` })
    flat.push(...f.flat.map((m) => `${ref(r, m.a.c)}:${ref(r, m.b.c)}`))
  }
  const numbers = [...s.rows.keys()].sort((a, b) => a - b)
  if (s.data.bare && made.length > 0) s.cuts.into(s.data, made.sort((a, b) => a.r - b.r).map((x) => x.xml).join(''))
  else for (const m of made.sort((a, b) => a.r - b.r)) { const next = numbers.find((n) => n > m.old); const pos = next === undefined ? s.data.close : s.rows.get(next).from; s.cuts.put(pos, pos, m.xml) }
  s.formulasMoved = made.length > 0 || rows.any || (s.wrote ?? []).some((x) => x.cell?.node.child('x:f') || (x.value && typeof x.value === 'object'))
  settings(work, s, rows, flat, lostAt)
}
/** A formula of the row above as the new row needs it: its own row, the rows above it, and fixed cells where they now stand. */
function likeAbove(work, formula, s, model, r) {
  return mapRefs(formula, ({ sheet, a, b }) => {
    const map = sheet === null ? work.moves.get(s) : [...work.moves].find(([x]) => x.name.toLowerCase() === sheet.toLowerCase())?.[1]
    const go = (x) => ({ r: Math.max(1, x.fixed ? map?.to(x.r) ?? x.r : r + x.r - model) })
    return { a: go(a), b: b ? go(b) : null }
  })
}

const LISTS = { 'x:mergeCells': false, 'x:hyperlinks': false, 'x:dataValidations': true, 'x:protectedRanges': true, 'x:ignoredErrors': true }
/** Joined cells, colours by rule, lists to choose from, links, page breaks: all of it names cells. */
function settings(work, s, rows, flat, lostAt) {
  const { root } = s.tree
  const w = s.tree.write
  const place = (n, a, grow) => { const x = n.attrs().get(a); if (!x) return true; const to = shiftPlaces(x.value, rows, grow); if (to === null) return false; if (to !== x.value) s.cuts.put(x.from, x.to, to); return true }
  const says = (n) => { const was = s.tree.inside(n); const at = spanOf((n.up.attr('sqref') ?? '').split(/\s+/)[0] ?? ''); const to = follow(work, was, s.name, at?.a.r ?? null, lostAt({ r: at?.a.r ?? 1, c: at?.a.c ?? 0 })); if (to !== was) s.cuts.put(n.open, n.close, esc(to)) }
  const sized = root.child('x:dimension')
  if (sized && rows.any) place(sized, 'ref', true)
  if (rows.any) for (const [name, grow] of Object.entries(LISTS)) {
    const box = root.child(name)
    if (!box) continue
    const left = box.kids.filter((k) => { const stays = place(k, k.attr('sqref') === null ? 'ref' : 'sqref', grow); if (!stays) s.cuts.put(k.from, k.to, ''); return stays })
    const more = name === 'x:mergeCells' ? flat : []
    if (left.length + more.length === 0) { s.cuts.list = s.cuts.list.filter((c) => c.from < box.from || c.to > box.to); s.cuts.put(box.from, box.to, ''); continue }
    if (more.length > 0) s.cuts.into(box, more.map((m) => `<${w('x:mergeCell')} ref="${m}"/>`).join(''))
    if (box.attr('count') !== null && left.length + more.length !== box.kids.length) s.cuts.attr(box, 'count', String(left.length + more.length))
  }
  for (const k of root.kids) {
    if (k.name === 'x:conditionalFormatting' && rows.any && !place(k, 'sqref', true)) { s.cuts.put(k.from, k.to, ''); continue }
    if (k.name === 'x:conditionalFormatting') for (const f of k.all('x:formula')) says({ __proto__: f, up: k })
    if (k.name === 'x:dataValidations') for (const v of k.kids) if (!rows.any || shiftPlaces(v.attr('sqref') ?? 'A1', rows, true) !== null) for (const f of v.kids) if (/^formula[12]$/.test(local(f))) says(f)
    if (k.name === 'x:autoFilter' && rows.any) place(k, 'ref', true)
    if (k.name === 'x:rowBreaks' && rows.any) for (const b of k.kids) { const id = Number(b.attr('id')); if (rows.to(id) !== id) s.cuts.attr(b, 'id', String(rows.to(id))) }
    if (k.name === 'x:extLst') for (const e of deep(k)) {
      const was = local(e) === 'sqref' || local(e) === 'f' ? s.tree.inside(e) : null
      if (was === null || e.kids.length > 0) continue
      const to = local(e) === 'sqref' ? (rows.any ? shiftPlaces(was, rows, true) : was) : follow(work, was, s.name, null, () => {})
      if (to !== null && to !== was) s.cuts.put(e.open, e.close, esc(to))
    }
  }
}
function* deep(n) { for (const k of n.kids) { yield k; yield* deep(k) } }

/** Everything outside the changed sheets that names their cells: other sheets, names, charts, tables, notes, pictures. */
export async function shiftOthers(work) {
  const { book } = work
  const { parts } = book
  for (const s of book.sheets) if (!s.wrote && !work.moves.get(s)?.any) shiftSheet(work, s, new Rows(), {})
  for (const n of book.tree.root.child('x:definedNames')?.children('x:definedName') ?? []) {
    const was = book.tree.inside(n)
    const heads = /Print_Titles$/i.test(n.attr('name') ?? '')
    // The rows printed on top of each page stay the rows they are.
    const to = heads ? mapRefs(was, ({ sheet, a, b }) => { const rows = [...work.moves].find(([s]) => s.name.toLowerCase() === (sheet ?? '').toLowerCase())?.[1]; const area = rows && rows.area(a.r, (b ?? a).r, false); return area ? { a: { r: area.a }, b: b ? { r: area.b } : null } : null }) : follow(work, was, '', null, () => no(`other-cells-count-on-this: the name ${(n.attr('name') ?? '').slice(0, 40)}`))
    if (to !== was) book.cuts.put(n.open, n.close, esc(to))
  }
  for (const name of parts.names()) {
    if (/^xl\/charts\/(?:chart|chartEx)[^/]*\.xml$/i.test(name)) {
      const tree = treeOf(await parts.text(name))
      const cuts = new Cuts(tree.text)
      for (const f of deep(tree.top)) if (local(f) === 'f' && f.kids.length === 0) { const was = tree.inside(f); const to = follow(work, was, '', null, () => {}); if (to !== was) cuts.put(f.open, f.close, esc(to)) }
      if (cuts.any) parts.put(name, cuts.done())
    }
    if (/^xl\/pivotCache\/pivotCacheDefinition\d+\.xml$/i.test(name)) {
      const tree = treeOf(await parts.text(name))
      const from = tree.root.first('x:worksheetSource')
      const rows = from && [...work.moves].find(([s]) => s.name === from.attr('sheet'))?.[1]
      const to = rows?.any && from.attr('ref') ? shiftPlaces(from.attr('ref'), rows, true) : null
      if (to && to !== from.attr('ref')) { const cuts = new Cuts(tree.text); cuts.attr(from, 'ref', to); parts.put(name, cuts.done()); work.notes.push('a pivot table reads these rows: it shows the new ones after "Refresh" in Excel') }
    }
  }
  for (const [s, rows] of work.moves) if (rows.any) await around(work, s, rows)
}

/** What lies on a sheet but is kept in parts of its own. */
async function around(work, s, rows) {
  const { parts } = work.book
  for (const l of await parts.links(s.path)) {
    if (!l.target || !parts.has(l.target)) continue
    if (l.type === 'drawing') {
      const tree = treeOf(await parts.text(l.target))
      const cuts = new Cuts(tree.text)
      for (const a of tree.root.kids) {
        const [from, to] = [a.child('xdr:from')?.child('xdr:row'), a.child('xdr:to')?.child('xdr:row')]
        if (!from) continue
        const was = Number(tree.inside(from))
        const by = rows.to(was + 1) - was - 1
        // It moves with its rows and keeps its size.
        if (by !== 0) for (const x of [from, to]) if (x) cuts.put(x.open, x.close, String(Math.max(0, Number(tree.inside(x)) + by)))
      }
      if (cuts.any) parts.put(l.target, cuts.done())
    } else if (/^(?:comments|threadedComment)$/.test(l.type)) {
      const tree = treeOf(await parts.text(l.target))
      const cuts = new Cuts(tree.text)
      for (const c of deep(tree.top)) if (/^(?:comment|threadedComment)$/.test(local(c)) && c.attr('ref')) { const to = shiftPlaces(c.attr('ref'), rows, false); if (to === null) cuts.put(c.from, c.to, ''); else if (to !== c.attr('ref')) cuts.attr(c, 'ref', to) }
      if (cuts.any) parts.put(l.target, cuts.done())
    } else if (l.type === 'vmlDrawing') {
      // Not real XML, so it is read as text.
      const was = await parts.text(l.target)
      const to = was.replace(/<v:shape\b[^]*?<\/v:shape>/g, (shape) => {
        const r = /<x:Row>\s*(\d+)\s*<\/x:Row>/.exec(shape)
        if (!r) return shape
        if (rows.gone.has(+r[1] + 1)) return ''
        const by = rows.to(+r[1] + 1) - +r[1] - 1
        return by === 0 ? shape : shape.replace(r[0], `<x:Row>${+r[1] + by}</x:Row>`).replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (all, list) => { const n = list.split(',').map((x) => Number(x.trim())); return n.length === 8 && n.every(Number.isFinite) ? `<x:Anchor>${[n[0], n[1], n[2] + by, n[3], n[4], n[5], n[6] + by, n[7]].join(', ')}</x:Anchor>` : all })
      })
      if (to !== was) parts.put(l.target, to)
    } else if (l.type === 'table') {
      const tree = treeOf(await parts.text(l.target))
      const cuts = new Cuts(tree.text)
      const totals = Number(tree.root.attr('totalsRowCount') ?? 0) > 0
      for (const n of [tree.root, tree.root.child('x:autoFilter')]) if (n?.attr('ref')) { const to = shiftPlaces(n.attr('ref'), rows, !totals || n !== tree.root); if (to === null) no(`other-cells-count-on-this: the table ${tree.root.attr('displayName') ?? ''}`); if (to !== n.attr('ref')) cuts.attr(n, 'ref', to) }
      if (cuts.any) parts.put(l.target, cuts.done())
    }
  }
}

/** The heads of a table are kept twice in the file. When they differ, Excel calls the file broken. */
export async function headsOfTables(work) {
  const { parts } = work.book
  for (const s of work.book.sheets) {
    if (!s.wrote) continue
    for (const l of (await parts.links(s.path)).filter((x) => x.type === 'table' && x.target && parts.has(x.target))) {
      const tree = treeOf(await parts.text(l.target))
      const area = spanOf(tree.root.attr('ref') ?? '')
      if (!area || tree.root.attr('headerRowCount') === '0') continue
      const cuts = new Cuts(tree.text)
      const rows = work.moves.get(s) ?? new Rows()
      const columns = tree.root.child('x:tableColumns')?.children('x:tableColumn') ?? []
      for (const x of s.wrote) {
        const column = rows.to(x.r) === area.a.r ? columns[x.c - area.a.c] : null
        if (!column) continue
        const now = x.words ? wordsNow(x.words) : x.value === null || x.value === '' ? no(`other-cells-count-on-this: ${s.name}!${ref(x.r, x.c)} is the head of a table`) : String(x.value)
        if (columns.some((c) => c !== column && (c.attr('name') ?? '').toLowerCase() === now.toLowerCase())) no(`other-cells-count-on-this: the table has a column "${now.slice(0, 40)}" already`)
        cuts.attr(column, 'name', esc(now).replace(/\n/g, '_x000a_'))
      }
      if (cuts.any) parts.put(l.target, cuts.done())
    }
  }
}
function wordsNow(h) { let out = h.said; for (const e of [...h.list].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to); return out }

/** Excel keeps a list of its formulas. When they move, the list is wrong; without it Excel makes a new one. */
export async function dropCalcList(work) {
  const { book } = work
  if (!book.sheets.some((s) => s.formulasMoved)) return
  const l = book.links.find((x) => x.type === 'calcChain')
  if (!l?.target || !book.parts.has(l.target)) return
  book.parts.drop(l.target)
  await book.parts.unkind(l.target)
  await book.parts.unlink(book.main, l.id)
}
export { colName, unesc }
