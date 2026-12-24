/**
 * Changes named places of a Word file and leaves all the rest as it was. All places are found in the file as it came, then
 * everything is written in one go: all of it or nothing.
 */
import { no, short } from './parts.mjs'
import { Cuts, treeOf } from './xml.mjs'
import { blanksOf, joinedOn, pick } from './word-blanks.mjs'
import { cellsOf, cellText, isContents, lineOf, paragraphsIn, rowsOf, wordsOf } from './word-text.mjs'
import { findWords, rewrite, runText, sameWords } from './word-words.mjs'

/** What must not stand in a file twice, or belongs only to the piece that was copied. */
const ONLY_ONCE = ['w:bookmarkStart', 'w:bookmarkEnd', 'w:commentRangeStart', 'w:commentRangeEnd', 'w:sectPr', 'w:footnoteReference', 'w:endnoteReference', 'w:proofErr', 'w:lastRenderedPageBreak', 'w:tblHeader']
/** Marks of a tracked change on the sign at the end of a line. */
const TRACKED = ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rPrChange', 'w:pPrChange', 'w:trPrChange', 'w:tcPrChange', 'w:cellIns', 'w:cellDel']
const YES = /^(?:yes|y|true|x|1|tick(?:ed)?|हाँ|हां|✓|✔|☑|☒)$/i
const NOT = /^(?:no|n|false|0|untick(?:ed)?|नहीं|नही|☐|)$/i

/** The look of the text of a line, to write new words the same way. */
function lookOf(p) {
  const line = lineOf(p)
  const run = line.pieces.find((x) => x.kind === 'words' && x.text.trim() !== '')?.run ?? line.pieces[0]?.run
  const own = run?.child('w:rPr')
  if (own) return p.tree.source(own)
  const mark = p.child('w:pPr')?.child('w:rPr')
  if (!mark || run) return ''
  const inside = mark.kids.filter((k) => !TRACKED.includes(k.name)).map((k) => p.tree.source(k)).join('')
  return inside ? `<${mark.tag}>${inside}</${mark.tag}>` : ''
}
/** How the line itself is set: its style and indent, without what may stand only once. */
function settingOf(p) {
  const pr = p.child('w:pPr')
  if (!pr) return ''
  const inside = pr.kids.filter((k) => k.name !== 'w:sectPr' && !TRACKED.includes(k.name)).map((k) => p.tree.source(k)).join('')
  return `<${pr.tag}>${inside}</${pr.tag}>`
}
export const paragraphLike = (p, text) => { const w = p.tree.write; return `<${w('w:p')}>${settingOf(p)}${text === '' ? '' : `<${w('w:r')}>${lookOf(p)}${runText(w, text)}</${w('w:r')}>`}</${w('w:p')}>` }

export class WordWork {
  constructor(word) { this.word = word; this.edits = new Map(); this.changed = []; this.notes = []; this.used = new Set(); this.sums = false }

  place(id, kinds) {
    const p = this.word.find(String(id).trim().toLowerCase())
    if (!p) no(`no-such-place: ${short(id, 40)}`)
    if (kinds && !kinds.includes(p.kind)) no(`wrong-kind-of-place: ${p.id} is a ${p.kind}`)
    return p
  }
  tell(place, was, now) { this.changed.push({ place, was: short(was, 300), now: short(now, 300) }) }
  edit(story, p, e) {
    if (this.used.has(p)) no(`two-changes-at-one-place: ${story.idOf(p)}`)
    this.edits.set(p, { story, list: [...(this.edits.get(p)?.list ?? []), e] })
  }
  /** The whole text of one line. A page break in it stays. */
  setLine(story, p, text) {
    const line = lineOf(p)
    const field = line.fields.find((f) => !/^HYPERLINK\b/i.test(f.says))
    if (field) no(`this-place-holds-a-field: ${story.idOf(p)} (${short(field.says, 30)})`)
    if (this.edits.has(p) || this.used.has(p)) no(`two-changes-at-one-place: ${story.idOf(p)}`)
    if (line.text === text) return false
    let from = 0
    const list = []
    for (const b of [...line.pieces.filter((x) => x.kind === 'break'), { from: line.text.length, to: 0 }]) { if (b.from > from || list.length === 0) list.push({ from, to: b.from, text: list.length === 0 ? text : '' }); from = b.to }
    this.edits.set(p, { story, list })
    return true
  }
  setCell(place, text) {
    const c = place.node
    if (joinedOn(c)) no(`inside-a-joined-cell: ${place.id}`)
    if (c.first('w:tbl')) no(`a-table-stands-in-this-cell: ${place.id}`)
    const [first, ...rest] = paragraphsIn(c)
    if (!first) no(`no-such-place: ${place.id}`)
    const line = this.setLine(place.story, first, text)
    for (const p of rest) {
      this.used.add(p)
      const holds = lineOf(p)
      if (!holds.picture && !p.child('w:pPr')?.child('w:sectPr') && p.up === first.up) place.story.cuts.put(p.from, p.to, '')
      else if (holds.text !== '') { this.used.delete(p); this.setLine(place.story, p, '') }
    }
    return line || rest.length > 0
  }

  /** The lines in which words are looked for: all, or those of one place and what is inside it. */
  *lines(within) {
    for (const s of this.word.stories) for (const x of s.order) {
      if (within && x.id !== within && !x.id.startsWith(`${within}.`)) continue
      if (x.kind === 'paragraph') yield { s, p: x.node, id: x.id }
      else if (x.kind === 'cell') for (const p of paragraphsIn(x.node)) yield { s, p, id: x.id }
    }
  }
  words({ was, now, place, all }) {
    const within = place ? this.place(place).id : null
    const hits = []
    const echo = []
    for (const l of this.lines(within)) for (const h of findWords(wordsOf(l.p), was)) {
      const again = isContents(l.p) || lineOf(l.p).fields.some((f) => /^(?:REF|STYLEREF)\b/i.test(f.says) && h.from >= f.from && h.to <= f.to)
      ;(again ? echo : hits).push({ ...l, ...h })
    }
    if (hits.length === 0) no(`not-found-in-the-file: "${short(was, 100)}"${within ? ` in ${within}` : ''}`)
    if (hits.length > 1 && !all) no(`stands-more-than-once: "${short(was, 100)}" stands ${hits.length} times: ${[...new Set(hits.map((h) => h.id))].slice(0, 12).join(', ')}`)
    for (const h of [...hits, ...echo]) this.edit(h.s, h.p, { from: h.from, to: h.to, text: now })
    for (const h of hits) this.tell(h.id, wordsOf(h.p).slice(h.from, h.to), now)
  }
  set({ place, now }) {
    const x = this.place(place, ['paragraph', 'cell'])
    const was = x.kind === 'cell' ? cellText(x.node) : wordsOf(x.node)
    const did = x.kind === 'cell' ? this.setCell(x, now) : this.setLine(x.story, x.node, now)
    if (did) this.tell(x.id, was, now)
    else this.notes.push(`${x.id} says this already`)
  }
  'add-rows'({ table, after, rows }) {
    const t = this.place(table, ['table'])
    const all = rowsOf(t.node)
    if (after < 0 || after > all.length) no(`no-such-row: ${t.id} has ${all.length} rows`)
    // Right under the heads the look comes from the first row of the list, not from the heads.
    const model = all[after <= 1 ? Math.min(1, all.length - 1) : after - 1]
    const cells = cellsOf(model)
    const next = all[after] ? cellsOf(all[after]) : []
    const made = rows.map((given, i) => {
      if (given.length !== cells.length) no(`wrong-number-of-cells: a row of ${t.id} has ${cells.length} cells, row ${i + 1} of yours has ${given.length}`)
      return this.copy(model, (tree, cuts) => cellsOf(tree.root).forEach((c, k) => {
        const joined = c.child('w:tcPr')?.child('w:vMerge')
        if (joined) cuts.put(joined.from, joined.to, next[k] && joinedOn(next[k]) ? `<${tree.write('w:vMerge')}/>` : '')
        this.fresh(c, joined && next[k] && joinedOn(next[k]) ? '' : given[k], cuts)
      }))
    })
    const at = after === 0 ? all[0].from : all[after - 1].to
    t.story.cuts.put(at, at, made.join(''))
    made.forEach((_, i) => this.tell(`${t.id}, new row ${after + i + 1}`, '', rows[i].join(' | ')))
    this.sums = true
  }
  'remove-rows'({ table, from, to }) {
    const t = this.place(table, ['table'])
    const all = rowsOf(t.node)
    if (from < 1 || to < from || to > all.length) no(`no-such-row: ${t.id} has ${all.length} rows`)
    if (to - from + 1 === all.length) no('nothing-would-be-left')
    for (let i = from - 1; i < to; i++) {
      if (cellsOf(all[i]).some((c, k) => c.child('w:tcPr')?.child('w:vMerge') && !joinedOn(c) && all[to] && cellsOf(all[to])[k] && joinedOn(cellsOf(all[to])[k]))) no(`inside-a-joined-cell: ${t.id}.r${i + 1}`)
      t.story.cuts.put(all[i].from, all[i].to, '')
      this.tell(`${t.id}, row ${i + 1}`, cellsOf(all[i]).map(cellText).join(' | '), '')
    }
    this.sums = true
  }
  'add-text'({ after, text, like }) {
    const x = this.place(after, ['paragraph', 'table'])
    const model = like ? this.place(like, ['paragraph']) : x.kind === 'paragraph' ? x : x.story.order.find((y) => y.kind === 'paragraph') ?? no(`no-such-place: ${after}`)
    if (model.story !== x.story && model.story.tree.names !== x.story.tree.names && model.node.tag !== x.story.tree.write('w:p')) no(`wrong-kind-of-place: ${model.id}`)
    x.story.cuts.put(x.node.to, x.node.to, text.split('\n').map((t) => paragraphLike(model.node, t)).join(''))
    this.tell(`after ${x.id}`, '', text)
  }
  remove({ place }) {
    const x = this.place(place, ['paragraph', 'table'])
    if (x.node.first('w:sectPr')) no(`this-place-holds-page-settings: ${x.id}`)
    if (x.kind === 'paragraph' && x.node.up.kids.filter((k) => k.name === 'w:p').length < 2) { if (this.setLine(x.story, x.node, '')) this.tell(x.id, wordsOf(x.node), ''); return }
    if (this.edits.has(x.node) || this.used.has(x.node)) no(`two-changes-at-one-place: ${x.id}`)
    this.used.add(x.node)
    x.story.cuts.put(x.node.from, x.node.to, '')
    this.tell(x.id, x.kind === 'table' ? `the table ${rowsOf(x.node).slice(0, 3).map((r) => cellsOf(r).map(cellText).join(' | ')).join(' / ')}` : wordsOf(x.node), '')
  }

  /** A piece of the file once more, cleaned of what may stand only once. */
  copy(node, change) {
    const source = node.tree.source(node)
    const tree = treeOf(source, node.tree)
    const cuts = new Cuts(source)
    const clean = (n) => {
      for (const k of n.kids) {
        if (ONLY_ONCE.includes(k.name) || TRACKED.includes(k.name) || (k.name === 'w:id' && n.name === 'w:sdtPr')) { cuts.put(k.from, k.to, ''); continue }
        for (const a of ['w14:paraId', 'w14:textId']) { const at = k.attrs().get(a); if (at) cuts.put(at.whole[0], at.whole[1], '') }
        // What stands in a cell is written new; only its settings are cleaned.
        const inside = k.name === 'w:tc' ? k.child('w:tcPr') : k
        if (inside) clean(inside)
      }
    }
    clean(tree.top)
    change(tree, cuts)
    return cuts.done()
  }
  /** The cell of a copied row with new words: its settings and the look of its first line stay. */
  fresh(c, text, cuts) {
    const first = paragraphsIn(c)[0]
    const pr = c.child('w:tcPr')
    const from = pr ? pr.to : c.open
    if (c.bare || !first) return
    cuts.put(from, c.close, paragraphLike(first, text))
  }

  /** `values`: { blank, value }. A blank by its short name (b3), or by the words that stand with it. */
  fill(values) {
    const all = blanksOf(this.word)
    const done = new Set()
    for (const { blank, value } of values) {
      const b = pick(all, blank, sameWords)
      if (done.has(b)) no(`two-changes-at-one-place: ${b.id}`)
      done.add(b)
      for (const s of b.spots) this.fillSpot(b, s, String(value))
      this.tell(`${b.id} ${b.label}`.trim(), b.now ?? '', b.kind === 'tick' ? (YES.test(value.trim()) ? 'ticked' : 'not ticked') : value)
    }
    this.left = all.filter((b) => !done.has(b) && (b.kind !== 'tick') && !(b.now && b.now.trim() !== '' && b.kind !== 'name')).map((b) => ({ id: b.id, label: b.label, place: b.place }))
  }
  fillSpot(b, s, value) {
    const { story, p } = s
    if (b.kind === 'tick') {
      const yes = YES.test(value.trim())
      if (!yes && !NOT.test(value.trim())) no(`ticks-are-yes-or-no: ${b.id}`)
      if (s.field) return this.tickField(story, s.field, yes)
      if (s.control) return this.tickControl(story, s, yes)
      const sign = s.sign.startsWith('(') ? (yes ? '(X)' : '( )') : s.sign.startsWith('[') ? (yes ? '[X]' : '[ ]') : yes ? '☑' : '☐'
      return this.edit(story, p, { from: s.from, to: s.to, text: sign })
    }
    let text = value
    if (b.options && !b.options.some((o) => sameWords(o, value)) && !s.control?.free) no(`not-one-of-the-choices: ${b.id}. Choices: ${b.options.map((o) => short(o, 40)).slice(0, 12).join('; ')}`)
    if (b.options) text = b.options.find((o) => sameWords(o, value)) ?? value
    if (b.kind === 'cell') { this.setCell({ id: s.place, node: s.cell, story }, text); return undefined }
    if (s.control) {
      const { waiting, content } = s.control
      if (waiting) story.cuts.put(waiting.from, waiting.to, '')
      // The grey look of the waiting words must not stay on the real ones.
      for (const r of content.all('w:r')) { const style = r.child('w:rPr')?.child('w:rStyle'); if (waiting && style) story.cuts.put(style.from, style.to, '') }
      // Nothing stands in it yet, not even waiting words.
      if (s.from === s.to) { const w = story.tree.write; const run = `<${w('w:r')}>${runText(w, text)}</${w('w:r')}>`; story.cuts.into(content.first('w:p') ?? content, run); return undefined }
    }
    if (s.field?.data?.child('w:ddList')) {
      const list = s.field.data.child('w:ddList')
      const n = b.options.indexOf(text)
      const chosen = list.child('w:result')
      if (chosen) story.cuts.attr(chosen, 'w:val', String(n))
      else story.cuts.put(list.open, list.open, `<${story.tree.write('w:result')} ${story.tree.write('w:val')}="${n}"/>`)
      return undefined
    }
    if (s.field && s.from === s.to) { const at = s.field.after ?? no(`cannot-fill: ${b.id}`); const r = at.up; story.cuts.put(r.to, r.to, `<${r.tag}>${r.child('w:rPr') ? story.tree.source(r.child('w:rPr')) : ''}${runText(story.tree.write, text)}</${r.tag}>`); return undefined }
    const line = lineOf(p).text
    const [left, right] = [line[s.from - 1] ?? '', line[s.to] ?? '']
    // "Name:____" becomes "Name: Asha", not "Name:Asha".
    if (s.kind === 'gap' && text !== '') text = `${/[\p{L}\p{N}:,)]/u.test(left) ? ' ' : ''}${text}${/[\p{L}\p{N}(]/u.test(right) ? ' ' : ''}`
    if (lineOf(p).pieces.length === 0) { this.setLine(story, p, text); return undefined }
    return this.edit(story, p, { from: s.from, to: s.to, text })
  }
  tickField(story, f, yes) {
    const box = f.data?.child('w:checkBox') ?? no('cannot-fill')
    const now = box.child('w:checked')
    const mark = `<${story.tree.write('w:checked')} ${story.tree.write('w:val')}="${yes ? 1 : 0}"/>`
    if (now) story.cuts.put(now.from, now.to, mark)
    else story.cuts.into(box, mark)
  }
  tickControl(story, s, yes) {
    const { box, content } = s.control
    const w = story.tree.write
    const state = box.child(yes ? 'w14:checkedState' : 'w14:uncheckedState')?.attr('w14:val')
    const sign = state ? String.fromCodePoint(parseInt(state, 16)) : yes ? '☒' : '☐'
    const now = box.child('w14:checked')
    const mark = `<${w('w14:checked')} ${w('w14:val')}="${yes ? 1 : 0}"/>`
    if (now) story.cuts.put(now.from, now.to, mark)
    else story.cuts.into(box, mark, true)
    const t = content.first('w:t') ?? content.first('w:sym') ?? no('cannot-fill')
    story.cuts.put(t.from, t.to, runText(w, sign))
  }

  /** Writes it all down. Nothing was touched before this. */
  finish() {
    for (const [p, { story, list }] of this.edits) {
      const w = story.tree.write
      for (const x of [p, ...(p.twin ? [p.twin] : [])]) {
        if (rewrite(lineOf(x), list, story.cuts, (text) => runText(w, text))) continue
        const text = list.map((e) => e.text).join('')
        if (text !== '') story.cuts.into(x, `<${w('w:r')}>${lookOf(x)}${runText(w, text)}</${w('w:r')}>`)
      }
    }
    for (const s of this.word.stories) if (s.cuts.any) this.word.parts.put(s.name, s.cuts.done())
  }
}

export const WORD_CHANGES = ['words', 'set', 'add-rows', 'remove-rows', 'add-text', 'remove']
export function changeWord(word, changes) {
  const w = new WordWork(word)
  for (const c of changes) { if (!WORD_CHANGES.includes(c.do)) no(`not-in-this-kind-of-file: ${c.do}`); w[c.do](c.do === 'set' ? { ...c, now: c.now === null ? '' : String(c.now) } : c) }
  w.finish()
  return w
}

const figure = (s) => { const t = s.replace(/(?:₹|Rs\.?|INR|\/-|\s)/gi, ''); return /^-?\d[\d,]*(?:\.\d+)?$/.test(t) ? Number(t.replace(/,/g, '')) : null }
/** Word works out "sum of the figures above" only when somebody asks it to. So the figure is brought up to date here. */
export function freshSums(word) {
  const told = []
  for (const s of word.stories) for (const t of s.order.filter((x) => x.kind === 'table')) {
    const rows = rowsOf(t.node).map(cellsOf)
    rows.forEach((r, i) => r.forEach((c, k) => {
      const p = paragraphsIn(c).find((x) => lineOf(x).fields.some((f) => /^=\s*SUM\s*\(\s*ABOVE\s*\)/i.test(f.says)))
      const f = p && lineOf(p).fields.find((x) => /^=\s*SUM/i.test(x.says))
      if (!f || f.to === f.from) return
      const figures = rows.slice(1, i).map((x) => (x.length === r.length ? figure(cellText(x[k])) : null)).filter((n) => n !== null)
      const was = lineOf(p).text.slice(f.from, f.to)
      const places = (/\.(\d+)/.exec(was)?.[1] ?? '').length
      const sum = figures.reduce((n, x) => n + Math.round(x * 100), 0) / 100
      const plain = sum.toFixed(places)
      const now = /,/.test(was) || Math.abs(sum) >= 1000 && !/^\d{4,}/.test(was) ? sum.toLocaleString(/\d{1,2},\d{2},\d{3}/.test(was) || !/\d{3},\d{3},/.test(was) ? 'en-IN' : 'en-US', { minimumFractionDigits: places, maximumFractionDigits: places }) : plain
      if (now === was || figures.length === 0) return
      rewrite(lineOf(p), [{ from: f.from, to: f.to, text: now }], s.cuts, (text) => runText(s.tree.write, text))
      told.push({ place: `${t.id}.r${i + 1}.c${k + 1}`, was, now })
    }))
    if (s.cuts.any) word.parts.put(s.name, s.cuts.done())
  }
  return told
}
