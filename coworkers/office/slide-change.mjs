/**
 * Changes named places of a PowerPoint file and leaves all the rest as it was. Places are s2.p3 (the third line on the
 * second slide), s2.t1.r2.c1 (a cell) and s2.n1 (a line of the notes), in the order in which the slides are shown.
 */
import { esc, linksOf, no, short } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'
import { blanksInText, numbered, pick } from './word-blanks.mjs'
import { findWords, rewrite, sameWords } from './word-words.mjs'


export function slideLine(p) {
  if (p.line) return p.line
  const pieces = []
  let size = 0
  const add = (text, node, run, kind) => { pieces.push({ text, from: size, to: size + text.length, node, run, kind }); size += text.length }
  for (const k of p.kids) {
    if (k.name === 'a:r') { const t = k.child('a:t'); if (t) add(p.tree.inside(t), t, k, 'words') }
    else if (k.name === 'a:br') add('\n', k, k, 'sign')
    // The number of the slide or the day of today: written by the program itself.
    else if (k.name === 'a:fld') { const t = k.child('a:t'); if (t) add(p.tree.inside(t), t, k, 'field') }
  }
  p.line = { text: pieces.map((x) => x.text).join(''), pieces }
  return p.line
}
const cellWords = (c) => [...c.all('a:p')].map((p) => slideLine(p).text).join('\n')

class Slide {
  constructor(n, name, text, id, notes) {
    Object.assign(this, { n, name, id, tree: treeOf(text), places: new Map(), order: [] })
    this.cuts = new Cuts(text)
    const count = { p: 0, t: 0 }
    const add = (x) => { this.places.set(x.id, x); this.order.push(x) }
    const walk = (node) => {
      for (const k of node.kids) {
        if (k.name === 'mc:Fallback') continue
        if (k.name === 'a:tbl') {
          const t = `s${n}.t${++count.t}`
          add({ id: t, kind: 'table', node: k, part: this })
          k.children('a:tr').forEach((r, i) => r.children('a:tc').forEach((c, j) => add({ id: `${t}.r${i + 1}.c${j + 1}`, kind: 'cell', node: c, row: r, part: this })))
        } else if (k.name === 'a:p') add({ id: `s${n}.p${++count.p}`, kind: 'paragraph', node: k, part: this })
        else walk(k)
      }
    }
    walk(this.tree.root)
    if (notes) {
      this.notes = { name: notes.name, tree: treeOf(notes.text) }
      this.notes.cuts = new Cuts(notes.text)
      let i = 0
      for (const sp of this.notes.tree.root.all('p:sp')) if (sp.first('p:ph')?.attr('type') === 'body') for (const p of sp.all('a:p')) add({ id: `s${n}.n${++i}`, kind: 'paragraph', node: p, part: this.notes })
    }
  }
}

export async function openSlides(parts) {
  const main = (await parts.links('')).find((l) => l.type === 'officeDocument')?.target ?? 'ppt/presentation.xml'
  const text = await parts.text(main)
  if (!text) no('cannot-be-opened')
  const tree = treeOf(text)
  if (tree.root.name !== 'p:presentation') no('cannot-be-opened')
  const links = await parts.links(main)
  const slides = []
  for (const id of tree.root.child('p:sldIdLst')?.children('p:sldId') ?? []) {
    const l = links.find((x) => x.id === id.attr('r:id'))
    const xml = l?.target && await parts.text(l.target)
    if (!xml) no('cannot-be-opened')
    const note = (await parts.links(l.target)).find((x) => x.type === 'notesSlide')?.target
    slides.push(new Slide(slides.length + 1, l.target, xml, id, note && parts.has(note) ? { name: note, text: await parts.text(note) } : null))
  }
  return { parts, main, tree, links, slides, cuts: new Cuts(text) }
}

export class SlideWork {
  constructor(deck) { this.deck = deck; this.edits = new Map(); this.changed = []; this.notes = []; this.later = []; this.gone = new Set() }
  tell(place, was, now) { this.changed.push({ place, was: short(was, 300), now: short(now, 300) }) }
  place(id, kinds) {
    const want = String(id).trim().toLowerCase()
    const x = this.deck.slides.find((s) => s.places.has(want))?.places.get(want) ?? no(`no-such-place: ${short(id, 40)}`)
    if (kinds && !kinds.includes(x.kind)) no(`wrong-kind-of-place: ${x.id} is a ${x.kind}`)
    return x
  }
  slide(n) { return this.deck.slides[n - 1] ?? no(`no-such-place: slide ${n}. The file has ${this.deck.slides.length} slides`) }
  edit(part, p, e) { const had = this.edits.get(p); if (had?.whole || (e.whole && had)) no('two-changes-at-one-place'); this.edits.set(p, { part, whole: e.whole, list: [...(had?.list ?? []), e] }) }
  setLine(x, p, text) {
    const line = slideLine(p)
    if (line.pieces.some((k) => k.kind === 'field')) no(`this-place-holds-a-field: ${x.id}`)
    if (line.text !== text) this.edit(x.part, p, { from: 0, to: line.text.length, text, whole: true })
  }
  set({ place, now }) {
    const x = this.place(place, ['paragraph', 'cell'])
    const text = now === null ? '' : String(now)
    this.tell(x.id, x.kind === 'cell' ? cellWords(x.node) : slideLine(x.node).text, text)
    if (x.kind === 'paragraph') return this.setLine(x, x.node, text)
    if (x.node.attr('hMerge') === '1' || x.node.attr('vMerge') === '1') no(`inside-a-joined-cell: ${x.id}`)
    const [first, ...rest] = x.node.all('a:p')
    this.setLine(x, first, text)
    for (const p of rest) x.part.cuts.put(p.from, p.to, '')
    return undefined
  }
  words({ was, now, place, all }) {
    const within = place ? (/^s\d+$/i.test(place.trim()) ? (this.slide(Number(place.trim().slice(1))), place.trim().toLowerCase()) : this.place(place).id) : null
    const hits = []
    for (const s of this.deck.slides) for (const x of s.order) {
      if (x.kind === 'table' || (within && x.id !== within && !x.id.startsWith(`${within}.`))) continue
      for (const p of x.kind === 'cell' ? x.node.all('a:p') : [x.node]) for (const h of findWords(slideLine(p).text, was)) hits.push({ x, p, ...h })
    }
    if (hits.length === 0) no(`not-found-in-the-file: "${short(was, 100)}"${within ? ` in ${within}` : ''}`)
    if (hits.length > 1 && !all) no(`stands-more-than-once: "${short(was, 100)}" stands ${hits.length} times: ${[...new Set(hits.map((h) => h.x.id))].slice(0, 12).join(', ')}`)
    for (const h of hits) { this.edit(h.x.part, h.p, { from: h.from, to: h.to, text: now }); this.tell(h.x.id, slideLine(h.p).text.slice(h.from, h.to), now) }
  }
  'add-text'({ after, text, like }) {
    const x = this.place(after, ['paragraph'])
    const model = like ? this.place(like, ['paragraph']) : x
    if (model.part !== x.part) no(`wrong-kind-of-place: ${model.id}`)
    x.part.cuts.put(x.node.to, x.node.to, text.split('\n').map((t) => this.lineLike(model.node, t)).join(''))
    this.tell(`after ${x.id}`, '', text)
  }
  lineLike(p, text) {
    const w = p.tree.write
    const look = slideLine(p).pieces.find((k) => k.kind === 'words')?.run.child('a:rPr') ?? null
    const pr = p.child('a:pPr')
    return `<${w('a:p')}>${pr ? p.tree.source(pr) : ''}${text === '' ? '' : `<${w('a:r')}>${look ? p.tree.source(look) : ''}<${w('a:t')}>${esc(text)}</${w('a:t')}></${w('a:r')}>`}</${w('a:p')}>`
  }
  remove({ place }) {
    const x = this.place(place, ['paragraph', 'table'])
    if (this.edits.has(x.node)) no(`two-changes-at-one-place: ${x.id}`)
    this.tell(x.id, x.kind === 'table' ? 'the table' : slideLine(x.node).text, '')
    if (x.kind === 'table') { const frame = x.node.above('p:graphicFrame'); x.part.cuts.put(frame.from, frame.to, ''); return }
    // A box without any line is broken.
    if (x.node.up.children('a:p').length < 2) this.setLine(x, x.node, '')
    else x.part.cuts.put(x.node.from, x.node.to, '')
  }
  'add-rows'({ table, after, rows }) {
    const t = this.place(table, ['table'])
    const all = t.node.children('a:tr')
    if (after < 0 || after > all.length) no(`no-such-row: ${t.id} has ${all.length} rows`)
    const model = all[after <= 1 ? Math.min(1, all.length - 1) : after - 1]
    const cells = model.children('a:tc')
    const { source, write: w } = t.part.tree
    const made = rows.map((given, i) => {
      if (given.length !== cells.length) no(`wrong-number-of-cells: a row of ${t.id} has ${cells.length} cells, row ${i + 1} of yours has ${given.length}`)
      return `<${model.tag}${model.given}>${cells.map((c, k) => { const p = c.first('a:p'); const body = c.child('a:txBody'); const pr = c.child('a:tcPr'); return `<${c.tag}${c.given.replace(/\s(?:rowSpan|vMerge)="[^"]*"/g, '')}><${w('a:txBody')}>${body.kids.filter((x) => x.name !== 'a:p').map(source).join('')}${this.lineLike(p, given[k] === null ? '' : String(given[k]))}</${w('a:txBody')}>${pr ? source(pr) : ''}</${c.tag}>` }).join('')}</${model.tag}>`
    })
    const pos = after === 0 ? all[0].from : all[after - 1].to
    t.part.cuts.put(pos, pos, made.join(''))
    made.forEach((_, i) => this.tell(`${t.id}, new row ${after + i + 1}`, '', rows[i].join(' | ')))
    const frame = t.node.above('p:graphicFrame')
    const size = frame?.child('p:xfrm')?.child('a:ext')
    if (size) t.part.cuts.attr(size, 'cy', String(Number(size.attr('cy')) + rows.length * Number(model.attr('h') ?? 0)))
  }
  'remove-rows'({ table, from, to }) {
    const t = this.place(table, ['table'])
    const all = t.node.children('a:tr')
    if (from < 1 || to < from || to > all.length) no(`no-such-row: ${t.id} has ${all.length} rows`)
    if (to - from + 1 === all.length) no('nothing-would-be-left')
    for (const r of all.slice(from - 1, to)) { if (r.kids.some((c) => c.attr('rowSpan') || c.attr('vMerge'))) no(`inside-a-joined-cell: ${t.id}`); t.part.cuts.put(r.from, r.to, ''); this.tell(`${t.id}, row ${all.indexOf(r) + 1}`, r.children('a:tc').map(cellWords).join(' | '), '') }
  }
  'copy-slide'({ slide, after }) { const s = this.slide(slide); if (after > 0) this.slide(after); this.later.push({ copy: s, after }); this.tell(`new slide after slide ${after}`, '', `a copy of slide ${slide}`) }
  'remove-slide'({ slide }) {
    const s = this.slide(slide)
    if (this.gone.has(s)) no(`two-changes-at-one-place: slide ${slide}`)
    this.gone.add(s)
    if (this.gone.size === this.deck.slides.length) no('nothing-would-be-left')
    this.tell(`slide ${slide}`, s.order.filter((x) => x.kind === 'paragraph').map((x) => slideLine(x.node).text).filter(Boolean).join(' / '), '')
  }

  fill(values) {
    const all = blanksOfSlides(this.deck)
    const done = new Set()
    for (const { blank, value } of values) {
      const b = pick(all, blank, sameWords)
      if (done.has(b)) no(`two-changes-at-one-place: ${b.id}`)
      done.add(b)
      for (const x of b.spots) this.edit(x.part, x.p, { from: x.from, to: x.to, text: String(value) })
      this.tell(`${b.id} ${b.label}`.trim(), '', value)
    }
    this.left = all.filter((b) => !done.has(b)).map((b) => ({ id: b.id, label: b.label, place: b.place }))
  }

  async finish() {
    const { deck } = this
    for (const [p, { part, list }] of this.edits) {
      const w = part.tree.write
      const look = (r) => { const pr = r?.child('a:rPr'); return pr ? part.tree.source(pr) : '' }
      const write = (text, piece) => {
        if (piece.kind === 'sign') return text === '\n' ? part.tree.source(piece.node) : text === '' ? '' : `<${w('a:r')}>${look(piece.run)}<${w('a:t')}>${esc(text)}</${w('a:t')}></${w('a:r')}>`
        return `<${w('a:t')}>${text.split('\n').map(esc).join(`</${w('a:t')}></${w('a:r')}><${w('a:br')}>${look(piece.run)}</${w('a:br')}><${w('a:r')}>${look(piece.run)}<${w('a:t')}>`)}</${w('a:t')}>`
      }
      if (rewrite(slideLine(p), list, part.cuts, write)) continue
      const text = list.map((e) => e.text).join('')
      const end = p.child('a:endParaRPr')
      const run = text === '' ? '' : text.split('\n').map((t) => `<${w('a:r')}>${end ? `<${w('a:rPr')}${end.given}${end.bare ? '/>' : `>${part.tree.text.slice(end.open, end.close)}</${w('a:rPr')}>`}` : ''}<${w('a:t')}>${esc(t)}</${w('a:t')}></${w('a:r')}>`).join(`<${w('a:br')}/>`)
      if (end) part.cuts.put(end.from, end.from, run)
      else part.cuts.into(p, run)
    }
    for (const s of deck.slides) for (const part of [s, ...(s.notes ? [s.notes] : [])]) if (part.cuts.any) deck.parts.put(part.name, part.cuts.done())
    await this.wholeSlides()
  }
  async wholeSlides() {
    const { deck } = this
    const { parts } = deck
    if (this.later.length === 0 && this.gone.size === 0) return
    const list = deck.tree.root.child('p:sldIdLst')
    const ids = deck.slides.map((s) => Number(s.id.attr('id')))
    let id = Math.max(256, ...ids)
    const w = deck.tree.write
    for (const { copy, after } of this.later) {
      const name = await copyPart(parts, copy.name, ['notesSlide', 'comments'])
      const rel = await parts.link(deck.main, 'slide', name.replace(/^ppt\//, ''))
      const xml = `<${w('p:sldId')} id="${++id}" ${w('r:id')}="${rel}"/>`
      const pos = after === 0 ? list.open : deck.slides[after - 1].id.to
      deck.cuts.put(pos, pos, xml)
      this.inSection(copy, id)
    }
    for (const s of this.gone) {
      deck.cuts.put(s.id.from, s.id.to, '')
      this.inSection(s, null)
      await parts.unlink(deck.main, s.id.attr('r:id'))
      for (const n of [s.name, ...(s.notes ? [s.notes.name] : [])]) { parts.drop(n); if (parts.has(linksOf(n))) parts.drop(linksOf(n)); await parts.unkind(n) }
    }
    parts.put(deck.main, deck.cuts.done())
  }
  /** Decks cut into chapters name their slides once more. A slide that is missing there makes PowerPoint repair the file. */
  inSection(slide, id) {
    const { deck } = this
    const want = slide.id.attr('id')
    const walk = (n) => { for (const k of n.kids) { if (/(?:^|:)sldId$/.test(k.tag) && k.up !== deck.tree.root.child('p:sldIdLst') && k.attr('id') === want) { if (id === null) deck.cuts.put(k.from, k.to, ''); else deck.cuts.put(k.to, k.to, `<${k.tag} id="${id}"/>`) } else walk(k) } }
    const ext = deck.tree.root.child('p:extLst')
    if (ext) walk(ext)
  }
}
/** A part once more under a new name, with the charts and drawings that are its own. */
async function copyPart(parts, name, without) {
  const [, stem, ending] = /^(.*?)\d*(\.\w+)$/.exec(name)
  let n = 1
  while (parts.has(`${stem}${n}${ending}`)) n++
  const to = `${stem}${n}${ending}`
  const kinds = await parts.text('[Content_Types].xml')
  const kind = new RegExp(`PartName="/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*ContentType="([^"]*)"|ContentType="([^"]*)"[^>]*PartName="/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).exec(kinds)
  parts.put(to, /\.xml$/.test(name) ? await parts.text(name) : await parts.bytesOf(name))
  if (kind) await parts.kind(to, kind[1] ?? kind[2])
  const list = await parts.text(linksOf(name))
  if (list) {
    let own = list
    for (const l of await parts.links(name)) {
      const line = new RegExp(`<(?:\\w+:)?Relationship\\b[^>]*\\bId="${l.id}"[^>]*/>`).exec(own)?.[0]
      if (!line) continue
      if (without.includes(l.type)) own = own.replace(line, '')
      else if (l.target && ['chart', 'diagramData', 'package', 'chartUserShapes'].includes(l.type) && parts.has(l.target)) { const c = await copyPart(parts, l.target, []); own = own.replace(line, line.replace(/Target="[^"]*"/, `Target="/${c}"`)) }
    }
    parts.put(linksOf(to), own)
  }
  return to
}

export function blanksOfSlides(deck) {
  const found = []
  for (const s of deck.slides) for (const x of s.order) {
    if (x.kind === 'table') continue
    for (const p of x.kind === 'cell' ? x.node.all('a:p') : [x.node]) for (const b of blanksInText(slideLine(p).text)) found.push({ ...b, p, part: x.part, place: x.id })
  }
  return numbered(found)
}

export const SLIDE_CHANGES = ['words', 'set', 'add-rows', 'remove-rows', 'add-text', 'remove', 'copy-slide', 'remove-slide']
export async function changeSlides(deck, changes) {
  const w = new SlideWork(deck)
  for (const c of changes) { if (!SLIDE_CHANGES.includes(c.do)) no(`not-in-this-kind-of-file: ${c.do}`); w[c.do](c) }
  await w.finish()
  return w
}
