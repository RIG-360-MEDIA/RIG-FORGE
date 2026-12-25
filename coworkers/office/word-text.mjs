/**
 * A Word file as places people can name: p3 (a paragraph), t2.r4.c1 (a cell), h1.p1 (top of the page), f1.p1 (foot),
 * x1.p1 (a text box), n1.p1 (a foot note). Words of one line are often split over many small pieces; here they are one text
 * that knows which piece each letter came from.
 */
import { no, placeOf, linksOf } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'

/** What only wraps text. */
const WRAPS = new Set(['w:ins', 'w:moveTo', 'w:hyperlink', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:fldSimple', 'w:customXml', 'w:dir', 'w:bdo'])
const TICKS = { F0A8: '☐', F06F: '☐', F071: '☐', F072: '☐', F0FE: '☑', F0FD: '☒', F052: '☑', F0A3: '☐' }
const instruction = (t) => t.replace(/\s+/g, ' ').trim()

/** The words of one paragraph, piece by piece, and the fields in it. */
export function lineOf(p) {
  if (p.line) return p.line
  const pieces = []
  const fields = []
  let size = 0
  let picture = false
  const open = []
  const add = (text, node, run, kind) => {
    if (open.some((f) => !f.result)) return
    pieces.push({ text, from: size, to: size + text.length, node, run, kind, field: open.at(-1) ?? null })
    size += text.length
  }
  const inRun = (r) => {
    for (const k of r.kids) {
      if (k.name === 'w:t') add(p.tree.inside(k), k, r, 'words')
      else if (k.name === 'w:tab' || k.name === 'w:ptab') add('\t', k, r, 'sign')
      else if (k.name === 'w:br' || k.name === 'w:cr') add('\n', k, r, k.attr('w:type') ? 'break' : 'sign')
      else if (k.name === 'w:noBreakHyphen') add('-', k, r, 'sign')
      else if (k.name === 'w:sym') add(TICKS[(k.attr('w:char') ?? '').toUpperCase()] ?? '\uFFFC', k, r, 'sign')
      else if (k.name === 'w:instrText') { const f = open.at(-1); if (f && !f.result) f.says += p.tree.inside(k) }
      else if (k.name === 'w:fldChar') {
        const type = k.attr('w:fldCharType')
        if (type === 'begin') open.push({ says: '', begin: k, run: r, result: false, from: size, to: size, data: k.child('w:ffData') })
        else if (type === 'separate') { const f = open.at(-1); if (f) { f.result = true; f.from = size; f.after = k } }
        else if (type === 'end') { const f = open.pop(); if (f) { f.to = f.result ? size : f.from; f.end = k; f.says = instruction(f.says); fields.push(f) } }
      } else if (['w:drawing', 'w:pict', 'w:object', 'mc:AlternateContent'].includes(k.name)) picture = true
    }
  }
  const walk = (n) => {
    for (const k of n.kids) {
      if (k.name === 'w:r') inRun(k)
      else if (k.name === 'w:fldSimple') { const from = size; walk(k); fields.push({ says: instruction(k.attr('w:instr') ?? ''), begin: k, from, to: size, result: true, data: null, simple: true }) }
      else if (WRAPS.has(k.name)) walk(k)
    }
  }
  walk(p)
  p.line = { text: pieces.map((x) => x.text).join(''), pieces, fields, picture }
  return p.line
}
export const wordsOf = (p) => lineOf(p).text
/** The paragraphs of a cell or a box, without those of a table inside it. */
export function paragraphsIn(n) {
  const out = []
  const walk = (x) => { for (const k of x.kids) { if (k.name === 'w:p') out.push(k); else if (['w:sdt', 'w:sdtContent', 'w:customXml', 'w:ins'].includes(k.name)) walk(k) } }
  walk(n)
  return out
}
export const cellText = (c) => paragraphsIn(c).map(wordsOf).join('\n')
/** Rows and cells may sit in wrappers of their own. */
const under = (n, name) => { const out = []; const walk = (x) => { for (const k of x.kids) { if (k.name === name) out.push(k); else if (['w:sdt', 'w:sdtContent', 'w:customXml', 'w:ins'].includes(k.name)) walk(k) } }; walk(n); return out }
export const rowsOf = (t) => under(t, 'w:tr')
export const cellsOf = (r) => under(r, 'w:tc')

/** One part of the file with all its places in the order of reading. */
class Story {
  constructor(name, key, text) {
    this.name = name
    this.key = key
    this.tree = treeOf(text)
    this.cuts = new Cuts(text)
    this.places = new Map()
    this.ids = new Map()
    this.order = []
    this.count = { p: 0, t: 0, x: 0 }
    this.walk(this.tree.root.child('w:body') ?? this.tree.root, key, this.count)
  }
  add(place) { this.places.set(place.id, place); this.ids.set(place.node, place.id); this.order.push(place) }
  /** Where a paragraph stands: its own place, or the cell it is in. */
  idOf(p) { for (let n = p; n; n = n.up) { const id = this.ids.get(n); if (id) return id } return '' }
  walk(n, key, count) {
    for (const k of n.kids) {
      if (k.name === 'w:p') { count.p += 1; this.paragraph(k, `${key}p${count.p}`, null) }
      else if (k.name === 'w:tbl') this.table(k, key, count)
      else if (k.name === 'w:footnote' || k.name === 'w:endnote') { if (!k.attr('w:type')) this.walk(k, key, count) }
      else if (['w:sdt', 'w:sdtContent', 'w:customXml', 'w:ins'].includes(k.name)) this.walk(k, key, count)
    }
  }
  table(t, key, count) {
    count.t += 1
    const id = `${key}t${count.t}`
    this.add({ id, kind: 'table', node: t, story: this })
    rowsOf(t).forEach((r, i) => cellsOf(r).forEach((c, k) => {
      const cell = { id: `${id}.r${i + 1}.c${k + 1}`, kind: 'cell', node: c, row: r, table: t, story: this, at: [id, i + 1, k + 1] }
      this.add(cell)
      paragraphsIn(c).forEach((p) => this.boxes(p, cell))
      const inner = (x) => { for (const y of x.kids) { if (y.name === 'w:tbl') this.table(y, key, count); else if (['w:sdt', 'w:sdtContent', 'w:customXml'].includes(y.name)) inner(y) } }
      inner(c)
    }))
  }
  paragraph(p, id) { this.add({ id, kind: 'paragraph', node: p, story: this }); this.boxes(p) }
  /** Text boxes. Word keeps each one twice, for new and for old programs: both must say the same. */
  boxes(p) {
    for (const box of p.all('w:txbxContent', ['mc:Fallback', 'w:txbxContent'])) {
      this.count.x += 1
      const both = box.above('mc:AlternateContent')
      const old = both?.child('mc:Fallback')?.first('w:txbxContent')
      const twins = old ? paragraphsIn(old) : []
      const own = paragraphsIn(box)
      if (twins.length === own.length) own.forEach((x, i) => { if (wordsOf(x) === wordsOf(twins[i])) x.twin = twins[i] })
      this.walk(box, `${this.key}x${this.count.x}.`, { p: 0, t: 0, x: 0 })
    }
  }
}

const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true })
export async function openWord(parts) {
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'word/document.xml'
  const text = await parts.text(main)
  if (!text) no('cannot-be-opened')
  const links = await parts.links(main)
  const stories = [new Story(main, '', text)]
  if (stories[0].tree.root.name !== 'w:document') no('cannot-be-opened')
  const more = async (type, letter) => { for (const [i, l] of links.filter((x) => x.type === type && x.target).sort((a, b) => natural(a.target, b.target)).entries()) { const t = await parts.text(l.target); if (t) stories.push(new Story(l.target, `${letter}${i + 1}.`, t)) } }
  await more('header', 'h')
  await more('footer', 'f')
  await more('footnotes', 'n')
  await more('endnotes', 'e')
  return { parts, main, links, stories, find: (id) => { for (const s of stories) { const p = s.places.get(id); if (p) return p } return null }, part: (type) => links.find((l) => l.type === type)?.target ?? null }
}
export { linksOf, placeOf }

/** A line of the list of contents repeats a heading; it is no second place of its own. */
export const isContents = (p) => /^(?:toc|contents|verzeichnis|inhalt)\s*\d*$/i.test(p.child('w:pPr')?.child('w:pStyle')?.attr('w:val') ?? '')
