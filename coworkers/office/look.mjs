/**
 * Looks at a finished file the way a person would who opens it: what is cut off, lies over other text, cannot be seen, is
 * pulled out of shape, or is an empty page. Nothing here draws the page, so only what is sure from sizes and colours is
 * told. A finding names a place, never words of the file.
 */
import { Parts } from './parts.mjs'
import { pictureSize } from './pixels.mjs'
import { treeOf } from './xml.mjs'

const MOST = 12
const num = (n, name) => { const v = n?.attr(name); return v === null || v === undefined || !/^-?\d+(?:\.\d+)?$/.test(v) ? null : Number(v) }
const words = (n) => [...n.all('a:t'), ...n.all('w:t')].map((t) => n.tree.inside(t)).join('')

/** How well one colour stands out on another, 1 (not at all) to 21. */
const light = (hex) => { const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const hard = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < 1.5 }
const hex = (v) => (v !== null && /^[0-9a-f]{6}$/i.test(v) ? v : null)

/** Pictures whose sides no longer fit each other. Turned ones count as right both ways: programs differ there. */
async function pulled(parts, part, tree, where) {
  const links = await parts.links(part)
  const out = []
  let n = 0
  for (const fill of [...tree.top.all('pic:blipFill'), ...tree.top.all('p:blipFill')]) {
    n += 1
    const target = links.find((l) => l.id === fill.child('a:blip')?.attr('r:embed'))?.target
    const size = (fill.up.child('pic:spPr') ?? fill.up.child('p:spPr'))?.first('a:ext')
    const [w, h] = [num(size, 'cx'), num(size, 'cy')]
    if (!target || !parts.has(target) || !w || !h) continue
    let real
    try { real = pictureSize(await parts.bytesOf(target)) } catch { continue } // Another kind of picture: its size is not known here.
    const cut = fill.child('a:srcRect')
    const part_ = (a, b) => 1 - ((num(cut, a) ?? 0) + (num(cut, b) ?? 0)) / 100_000
    const [rw, rh] = [real.width * part_('l', 'r'), real.height * part_('t', 'b')]
    if (rw <= 0 || rh <= 0) continue
    const off = (r) => Math.abs(Math.log((w / h) / r))
    if (Math.min(off(rw / rh), real.turn > 4 ? off(rh / rw) : Infinity) > 0.08) out.push(`picture ${n} ${where} is pulled out of shape`)
  }
  return out
}

async function word(parts) {
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'word/document.xml'
  const tree = treeOf(await parts.text(main))
  const body = tree.top.first('w:body')
  const out = []
  if (!body) return out
  // The room between the edges of the sheet, in twentieths of a point. With several kinds of pages the widest one counts.
  const rooms = [...body.all('w:sectPr')].map((s) => { const [size, edge] = [s.child('w:pgSz'), s.child('w:pgMar')]; const w = num(size, 'w:w'); return w === null ? null : { left: num(edge, 'w:left') ?? 0, sheet: w } }).filter(Boolean)
  const room = rooms.length > 0 ? Math.max(...rooms.map((r) => r.sheet - r.left)) : null
  if (room !== null) {
    body.children('w:tbl').forEach((t, i) => {
      const [grid, look] = [t.child('w:tblGrid'), t.child('w:tblPr')]
      const wide = (grid?.children('w:gridCol') ?? []).reduce((n, c) => n + (num(c, 'w:w') ?? 0), 0)
      const size = look?.child('w:tblW')
      // A table without a size of its own is fitted to the page by Word.
      const own = size?.attr('w:type') === 'dxa' ? num(size, 'w:w') ?? 0 : look?.child('w:tblLayout')?.attr('w:type') === 'fixed' ? wide : 0
      if (own > room + 60) out.push(`table ${i + 1} is wider than the page: its right side is cut off`)
    })
    let n = 0
    for (const p of body.all('pic:pic')) { n += 1; const w = num(p.child('pic:spPr')?.first('a:ext'), 'cx'); if (w !== null && w / 635 > room + 60) out.push(`picture ${n} is wider than the page`) }
  }
  // Page breaks with nothing between them, or nothing after the last one.
  let since = false
  let empty = 0
  for (const k of body.kids) {
    if (k.name === 'w:sectPr') continue
    if (k.name !== 'w:p') { since = false; continue }
    const breaks = [...k.all('w:br')].filter((b) => b.attr('w:type') === 'page').map((b) => ({ at: b.from, turns: true }))
    const things = [...['w:drawing', 'w:pict', 'w:object'].flatMap((n) => [...k.all(n)]), ...[...k.all('w:t')].filter((t) => tree.inside(t).trim() !== '')].map((t) => ({ at: t.from, turns: false }))
    for (const x of [...breaks, ...things].sort((a, b) => a.at - b.at)) { if (x.turns && since) empty += 1; since = x.turns }
  }
  if (empty > 0) out.push(empty === 1 ? 'there is an empty page in it: two page breaks follow each other' : `there are ${empty} empty pages in it: page breaks follow each other`)
  if (since) out.push('the last page is empty: nothing stands after the last page break')
  let unseen = 0
  for (const r of body.all('w:r')) {
    const look = r.child('w:rPr')
    const colour = hex(look?.child('w:color')?.attr('w:val') ?? null)
    if (colour === null || words(r).trim() === '') continue
    const [p, cell] = [r.above('w:p'), r.above('w:tc')]
    const under = [look?.child('w:shd'), p?.child('w:pPr')?.child('w:shd'), cell?.child('w:tcPr')?.child('w:shd')].map((s) => hex(s?.attr('w:fill') ?? null)).find((x) => x !== null)
    // Without a colour of its own the ground may come from a style. Then it is not known, and nothing is said.
    const ground = under ?? (cell || p?.child('w:pPr')?.child('w:pStyle') || look.child('w:highlight') || look.child('w:rStyle') ? null : 'FFFFFF')
    if (ground && hard(colour, ground)) unseen += 1
  }
  if (unseen > 0) out.push(`text in ${unseen} place${unseen === 1 ? '' : 's'} has nearly the colour of its ground and cannot be read`)
  return [...out, ...await pulled(parts, main, tree, 'in the text')]
}

const INCH = 914_400
/** Room the words need, in inches, by the sizes that are written at them. Null when a size is not written there. */
function needs(shape, wide) {
  let high = 0
  for (const p of shape.first('p:txBody')?.children('a:p') ?? []) {
    const runs = p.children('a:r')
    const text = runs.map((r) => words(r)).join('')
    if (text === '') continue
    const sizes = runs.map((r) => num(r.child('a:rPr'), 'sz'))
    if (sizes.includes(null)) return null
    const size = Math.max(...sizes) / 100
    high += Math.max(1, Math.ceil(([...text].length * size * 0.48) / 72 / wide)) * (size * 1.2) / 72
  }
  return high
}
function onSlide(tree, sheet, at) {
  const out = []
  const boxes = []
  for (const s of tree.top.first('p:spTree')?.kids ?? []) {
    if (!['p:sp', 'p:pic', 'p:graphicFrame'].includes(s.name)) continue
    const place = s.child('p:xfrm') ?? s.child('p:spPr')?.child('a:xfrm')
    const [x, y, w, h] = [num(place?.child('a:off'), 'x'), num(place?.child('a:off'), 'y'), num(place?.child('a:ext'), 'cx'), num(place?.child('a:ext'), 'cy')]
    if ([x, y, w, h].includes(null)) continue
    const text = s.name === 'p:sp' && words(s).trim() !== ''
    const spare = 0.02 * sheet.w
    // A picture or a coloured shape may run over the edge on purpose. Words and tables never do.
    if ((text || s.name === 'p:graphicFrame') && (x < -spare || y < -spare || x + w > sheet.w + spare || y + h > sheet.h + spare)) out.push(`something on ${at} runs off its edge`)
    if (!text) continue
    boxes.push({ x, y, w, h })
    const [ground, body] = [hex(s.child('p:spPr')?.child('a:solidFill')?.child('a:srgbClr')?.attr('val') ?? null), s.first('a:bodyPr')]
    if (ground && [...s.all('a:rPr')].some((r) => { const c = hex(r.child('a:solidFill')?.child('a:srgbClr')?.attr('val') ?? null); return c !== null && hard(c, ground) })) out.push(`text on ${at} has nearly the colour of its box and cannot be read`)
    const fitted = body && (body.child('a:normAutofit') || body.child('a:spAutoFit') || body.attr('wrap') === 'none' || body.attr('vert'))
    const high = fitted || w < INCH / 2 ? null : needs(s, w / INCH - 0.2)
    if (high !== null && high > (h / INCH) * 1.2) out.push(`text on ${at} is longer than its box`)
  }
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    const over = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
    if (over > 0.4 * Math.min(a.w * a.h, b.w * b.h)) out.push(`two texts on ${at} lie on top of each other`)
  }))
  return out
}
async function slides(parts) {
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'ppt/presentation.xml'
  const deck = treeOf(await parts.text(main))
  const size = deck.top.first('p:sldSz')
  const sheet = { w: num(size, 'cx') ?? 12_192_000, h: num(size, 'cy') ?? 6_858_000 }
  const links = await parts.links(main)
  const out = []
  for (const [i, s] of [...deck.top.all('p:sldId')].entries()) {
    const name = links.find((l) => l.id === s.attr('r:id'))?.target
    if (!name || !parts.has(name)) continue
    const tree = treeOf(await parts.text(name))
    out.push(...onSlide(tree, sheet, `slide ${i + 1}`), ...await pulled(parts, name, tree, `on slide ${i + 1}`))
  }
  return out
}

/** A number as Excel writes it. The library knows no formats with Indian commas, so those are written out here. */
export function asShown(X, format, n) {
  try { return (X.default ?? X).SSF.format(format, n) } catch { const after = /0\.(0+)/.exec(format)?.[1].length ?? 0; return n.toLocaleString('en-IN', { minimumFractionDigits: after, maximumFractionDigits: after }) }
}

/** Numbers that Excel shows as #### because their column is too narrow. */
async function sheets(parts, bytes) {
  const X = await import('xlsx')
  const book = X.read(bytes, { type: 'array', cellNF: true, cellStyles: true })
  const wides = await Promise.all(parts.names().filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).map(async (n) => /\sdefaultColWidth\s*=/.test((await parts.text(n)).slice(0, 5000))))
  const usual = wides.includes(true) ? null : 8.43
  const out = []
  for (const name of book.SheetNames) {
    const w = book.Sheets[name]
    const [cols, merged] = [w['!cols'] ?? [], w['!merges'] ?? []]
    const bad = new Map()
    for (const at of Object.keys(w)) {
      const c = w[at]
      if (at[0] === '!' || c.t !== 'n' || !c.z || c.z === 'General') continue
      const { r, c: k } = X.utils.decode_cell(at)
      const col = cols[k]
      const room = col?.hidden ? null : col?.width ?? col?.wch ?? usual
      if (room === null || merged.some((m) => r >= m.s.r && r <= m.e.r && k >= m.s.c && k <= m.e.c)) continue
      const need = [...asShown(X, c.z, c.v).trim()].reduce((n, l) => n + (/[.,:; '-]/.test(l) ? 0.55 : 1), 0)
      if (need > room + 0.3) bad.set(k, (bad.get(k) ?? 0) + 1)
    }
    for (const [k, n] of [...bad].slice(0, 4)) out.push(`column ${X.utils.encode_col(k)} of ${book.SheetNames.length > 1 ? `sheet ${book.SheetNames.indexOf(name) + 1}` : 'the sheet'} is too narrow: ${n} number${n === 1 ? ' shows' : 's show'} as ####`)
  }
  return out
}

export async function looked(kind, bytes) {
  const parts = await Parts.open(bytes)
  const out = kind === 'word' ? await word(parts) : kind === 'slides' ? await slides(parts) : await sheets(parts, bytes)
  return { faults: [...new Set(out)].slice(0, MOST) }
}
