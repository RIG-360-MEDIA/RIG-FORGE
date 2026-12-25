/**
 * What rows put in or taken out mean for every formula and every place that names cells. A sum that ended at the row
 * above the new ones covers the new ones too: that is what people expect of a total.
 */
import { no } from './parts.mjs'

export const colOf = (s) => [...s.toUpperCase()].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1
export const colName = (c) => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
/** "B12" as { r: 12, c: 1 }: rows are counted from 1, as people see them. */
export const at = (ref) => { const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(ref.trim()); return m ? { r: +m[2], c: colOf(m[1]) } : null }
export const ref = (r, c) => `${colName(c)}${r}`
export const spanOf = (s) => { const [a, b] = s.split(':').map(at); return a ? { a, b: b ?? a } : null }

const SHEET = "(?:'(?:[^']|'')+'|(?:\\[\\d+\\])?[\\p{L}_\\\\][\\p{L}\\p{M}\\p{N}_.\\\\]*(?::[\\p{L}_][\\p{L}\\p{M}\\p{N}_.]*)?|\\[\\d+\\][^!'\"()+\\-*/,;&<>= ]*)!"
const FIND = new RegExp(`"(?:[^"]|"")*"|(?<![\\p{L}\\p{N}_.$])(${SHEET})?(?:(\\$?)([A-Z]{1,3})(\\$?)(\\d{1,7})(?::(\\$?)([A-Z]{1,3})(\\$?)(\\d{1,7}))?|(\\$?)(\\d{1,7}):(\\$?)(\\d{1,7})|(\\$?[A-Z]{1,3}:\\$?[A-Z]{1,3}))(?![\\p{L}\\p{N}_.(!])|\\[(?:[^\\[\\]]|\\[[^\\]]*\\])*\\]|[\\p{L}_\\\\][\\p{L}\\p{M}\\p{N}_.\\\\]*`, 'giu')

const plainSheet = (s) => (s ? s.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : null)
/**
 * Goes through the cells a formula names. `change` gets { sheet, a: {r,c}, b, whole } and gives new rows { a, b }, or null
 * to leave it. Words in quotes, names, and cells of other files are never touched.
 */
export function mapRefs(formula, change) {
  return formula.replace(FIND, (all, sheet, d1, c1, d2, r1, d3, c2, d4, r2, e1, w1, e2, w2, cols) => {
    if (cols !== undefined) return all
    const name = plainSheet(sheet)
    if (name !== null && (/^\[|[\\/]|\[[^\]]*\]/.test(name) || name.includes(':'))) return all
    if (c1 !== undefined) {
      const one = { r: +r1, c: colOf(c1), fixed: d2 === '$', fixedCol: d1 === '$' }
      const two = c2 === undefined ? null : { r: +r2, c: colOf(c2), fixed: d4 === '$', fixedCol: d3 === '$' }
      if (one.c > 16383 || one.r < 1 || one.r > 1_048_576) return all
      const to = change({ sheet: name, a: one, b: two, whole: false })
      if (!to) return all
      const write = (p, x, dc, dr) => `${dc}${colName(x.c ?? p.c)}${dr}${x.r}`
      return `${sheet ?? ''}${write(one, to.a, d1, d2)}${two ? `:${write(two, to.b, d3, d4)}` : ''}`
    }
    if (w1 !== undefined) {
      const to = change({ sheet: name, a: { r: +w1, c: 0, fixed: e1 === '$', fixedCol: true }, b: { r: +w2, c: 16383, fixed: e2 === '$', fixedCol: true }, whole: true })
      return to ? `${sheet ?? ''}${e1}${to.a.r}:${e2}${to.b.r}` : all
    }
    return all
  })
}
/** A formula as it would stand some rows lower or columns further. */
export function moved(formula, down, right = 0) {
  if (down === 0 && right === 0) return formula
  const go = (x) => ({ r: x.fixed ? x.r : x.r + down, c: x.fixedCol ? x.c : x.c + right })
  return mapRefs(formula, ({ a, b }) => { const [x, y] = [go(a), b ? go(b) : null]; return x.r < 1 || x.c < 0 || (y && (y.r < 1 || y.c < 0)) ? null : { a: x, b: y } })
}

/** Which row goes where. `inserts`: after which row how many; `gone`: rows taken out. */
export class Rows {
  constructor() { this.inserts = new Map(); this.gone = new Set(); this.ends = new Set() }
  get any() { return this.inserts.size > 0 || this.gone.size > 0 }
  insert(after, n) { if (this.inserts.has(after)) no(`two-changes-at-one-place: after row ${after}`); this.inserts.set(after, n) }
  /** Where a row that stays is found afterwards. */
  to(r) {
    let out = r
    for (const [after, n] of this.inserts) if (after < r) out += n
    if (this.gone.size > 0 && r > 1_048_000) return Math.min(r, 1_048_576)
    for (const g of this.gone) if (g < r) out -= 1
    return Math.min(out, 1_048_576)
  }
  /** From the first to the last row of an area. `grow`: new rows right under it, or right above it, belong to it. */
  area(a, b, grow) {
    let [x, y] = [a, b]
    while (x <= b && this.gone.has(x)) x++
    while (y >= a && this.gone.has(y)) y--
    if (x > y) return null
    const more = grow && y === b ? this.inserts.get(b) ?? 0 : 0
    const above = grow && x === a && more === 0 && !this.ends.has(a - 1) ? this.inserts.get(a - 1) ?? 0 : 0
    return { a: this.to(x) - above, b: this.to(y) + more }
  }
}

/** `home`: the sheet of the formula and its row; `sheet`: the sheet whose rows moved. `lost` is told about cells that are gone,
 * `sized` when an area now has more or fewer rows. */
export function shiftFormula(formula, { sheet, home, row, rows, lost, sized = () => {} }) {
  const same = (x) => (x ?? home).toLowerCase() === sheet.toLowerCase()
  // Rows that a formula beside the new rows looks at are its own business; a total stands below, or on another sheet.
  const outside = (last) => home.toLowerCase() !== sheet.toLowerCase() || row === null || row > last
  const chain = home.toLowerCase() === sheet.toLowerCase() && row !== null ? longSum(formula, rows, row) : null
  const out = mapRefs(chain ?? formula, ({ sheet: s, a, b }) => {
    if (!same(s)) return null
    if (!b) { if (rows.gone.has(a.r)) { lost(ref(a.r, a.c)); return null } return { a: { r: rows.to(a.r) }, b: null } }
    const [lo, hi] = a.r <= b.r ? [a, b] : [b, a]
    const to = rows.area(lo.r, hi.r, outside(hi.r))
    if (!to) { lost(`${ref(lo.r, lo.c)}:${ref(hi.r, hi.c)}`); return null }
    if (to.b - to.a !== hi.r - lo.r) sized()
    return a.r <= b.r ? { a: { r: to.a }, b: { r: to.b } } : { a: { r: to.b }, b: { r: to.a } }
  })
  return chain === null ? out : out.replace(/\uE001(\d+)\uE002/g, (_, r) => r)
}
/** A total written as E5+E6+E7 gets the new rows too. They are written as they will stand and marked, so nobody moves them again. */
function longSum(formula, rows, row) {
  if (!/^\s*\$?[A-Z]{1,3}\$?\d+(?:\s*\+\s*\$?[A-Z]{1,3}\$?\d+)+\s*$/i.test(formula)) return null
  const parts = formula.split('+').map((x) => at(x))
  if (parts.some((p) => p.c !== parts[0].c)) return null
  const last = Math.max(...parts.map((p) => p.r))
  const n = rows.inserts.get(last)
  if (!n || row <= last || parts.length < 2 || parts.some((p, i) => i > 0 && p.r !== parts[i - 1].r + 1)) return null
  const first = rows.to(last) + 1
  return `${formula}${Array.from({ length: n }, (_, i) => `+${colName(parts[0].c)}\uE001${first + i}\uE002`).join('')}`
}

/** Places such as "A4:F20 H4" in the settings of a sheet. Gives null when nothing is left of them. */
export function shiftPlaces(text, rows, grow) {
  const out = text.trim().split(/\s+/).map((s) => {
    const x = spanOf(s)
    if (!x) return s
    const to = rows.area(x.a.r, x.b.r, grow)
    if (!to) return null
    return s.includes(':') || to.a !== to.b ? `${ref(to.a, x.a.c)}:${ref(to.b, x.b.c)}` : ref(to.a, x.a.c)
  }).filter((x) => x !== null)
  return out.length > 0 ? out.join(' ') : null
}
