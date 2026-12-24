/** Shows the places of a Word, Excel or PowerPoint file, and gives the file back with some of them changed. */
import { no, Parts } from './parts.mjs'
import { toWorkOut } from './sheet-answers.mjs'
import { blanksOfBook, changeBook, SheetWork } from './sheet-change.mjs'
import { colName, ref } from './sheet-shift.mjs'
import { holds, openBook } from './sheet-text.mjs'
import { blanksOfSlides, changeSlides, openSlides, slideLine, SlideWork } from './slide-change.mjs'
import { blanksOf, emptyRows } from './word-blanks.mjs'
import { changeWord, freshSums, WordWork } from './word-change.mjs'
import { putText } from './word-letter.mjs'
import { remarks } from './word-remarks.mjs'
import { settleWord } from './word-settle.mjs'
import { cellsOf, openWord, paragraphsIn, rowsOf, wordsOf } from './word-text.mjs'

const flat = (t) => t.replace(/\s*\n\s*/g, ' / ').trim()
const shown = (all) => all.map(({ id, kind, label, place }) => ({ id, kind, label, place }))
/** How a blank is shown in the middle of its line: [b3], [b4: client name], [b5 ☐], [b6: one of A / B]. */
const mark = (b) => (b.kind === 'tick' ? `[${b.id} ${b.now === 'yes' ? '☑' : '☐'}]` : `[${b.id}${b.options ? `: one of ${b.options.slice(0, 12).join(' / ')}` : b.spots[0].name ? `: ${b.label}` : ''}${b.now && b.kind !== 'name' && b.now.trim() !== '' ? `, now "${b.now.trim().slice(0, 80)}"` : ''}]`)
/** The marks of all blanks by the line, or the cell, they stand in. */
function marksOf(all) {
  const out = new Map()
  for (const b of all) for (const s of b.spots) { if (s.p) out.set(s.p, [...(out.get(s.p) ?? []), { from: s.from ?? 0, to: s.to ?? 0, text: mark(b) }]) }
  return (key, text) => [...(out.get(key) ?? [])].sort((a, b) => b.from - a.from || b.to - a.to).reduce((t, m) => t.slice(0, m.from) + m.text + t.slice(m.to), text)
}
const ROUND = { h: 'top of the page', f: 'foot of the page', n: 'foot notes', e: 'end notes' }

function wordPlaces(word, blanks) {
  const lines = []
  const line = marksOf(blanks)
  const cell = (c) => flat(paragraphsIn(c).map((p) => line(p, wordsOf(p))).join('\n')) || '(empty)'
  for (const s of word.stories) {
    if (s.key && s.order.some((x) => x.kind !== 'cell' && (x.kind === 'table' || wordsOf(x.node).trim() !== ''))) lines.push(`[${ROUND[s.key[0]]}]`)
    for (const x of s.order) {
      if (x.kind === 'paragraph') { const t = line(x.node, wordsOf(x.node)).trim(); if (t) lines.push(`${x.id}: ${flat(t)}`) }
      else if (x.kind === 'table') rowsOf(x.node).forEach((r, i) => lines.push(`${x.id}.r${i + 1}: ${cellsOf(r).map(cell).join(' | ')}`))
    }
  }
  return lines
}
const sheetPlaces = (book, blanks) => book.sheets.flatMap((s) => {
  const rows = new Map()
  const here = blanks.flatMap((b) => b.spots.filter((x) => x.s === s).map((x) => ({ ...x, mark: mark(b) })))
  const at = new Map(here.filter((x) => x.kind !== 'cell').map((x) => [ref(x.r, x.c), here.filter((y) => y.r === x.r && y.c === x.c)]))
  for (const c of s.cells.values()) { const h = holds(book, c); const text = [...(at.get(c.ref) ?? [])].sort((a, b) => b.from - a.from).reduce((t, m) => t.slice(0, m.from) + m.mark + t.slice(m.to), h.text); if (text !== '') rows.set(c.r, [...(rows.get(c.r) ?? []), { c: c.c, text: `${c.ref}: ${flat(text)}` }]) }
  for (const x of here) if (x.kind === 'cell') rows.set(x.r, [...(rows.get(x.r) ?? []), { c: x.c, text: `${ref(x.r, x.c)}: ${x.mark}` }])
  return [`[sheet ${s.name}${s.hidden ? ', hidden' : ''}]`, ...[...rows].sort((a, b) => a[0] - b[0]).map(([, r]) => r.sort((a, b) => a.c - b.c).map((x) => x.text).join(' | '))]
})
function slidePlaces(deck, blanks) {
  const line = marksOf(blanks)
  const said = (p) => line(p, slideLine(p).text)
  return deck.slides.flatMap((s) => [`[slide ${s.n}]`, ...s.order.flatMap((x) => {
    if (x.kind === 'paragraph') { const t = said(x.node).trim(); return t ? [`${x.id}: ${flat(t)}`] : [] }
    return x.kind === 'table' ? x.node.children('a:tr').map((r, i) => `${x.id}.r${i + 1}: ${r.children('a:tc').map((c) => flat([...c.all('a:p')].map(said).join('\n')) || '(empty)').join(' | ')}`) : []
  })])
}

export async function places(kind, bytes) {
  const parts = await Parts.open(bytes)
  if (kind === 'word') { const w = await openWord(parts); const all = blanksOf(w); return { lines: wordPlaces(w, all), blanks: shown(all), rows: emptyRows(w) } }
  if (kind === 'sheet') { const b = await openBook(parts); const all = blanksOfBook(b); return { lines: sheetPlaces(b, all), blanks: shown(all), rows: [] } }
  if (kind === 'slides') { const d = await openSlides(parts); const all = blanksOfSlides(d); return { lines: slidePlaces(d, all), blanks: shown(all), rows: [] } }
  return no('not-in-this-kind-of-file')
}

/** Comments and tracked changes of a Word file. */
export async function remarksOf(bytes) { return remarks(await openWord(await Parts.open(bytes))) }
export async function settle(bytes, what) {
  const parts = await Parts.open(bytes)
  const r = await settleWord(await openWord(parts), what)
  return { bytes: await parts.bytes(), left: [], ...r }
}

/** `what`: { changes } or { values } or { letter: { blocks, after, values }, pictures }. */
export async function change(kind, bytes, what) {
  const parts = await Parts.open(bytes)
  const out = (w, more = {}) => ({ changed: w.changed, notes: [...new Set(w.notes)], left: w.left ?? [], ...more })
  if (kind === 'word') {
    const word = await openWord(parts)
    let w
    if (what.changes) w = changeWord(word, what.changes)
    else {
      w = new WordWork(word)
      w.fill(what.letter ? what.letter.values : what.values)
      if (what.letter) await putText(w, { ...what.letter, pictures: what.pictures ?? {} })
      w.finish()
    }
    if (w.sums) {
      const after = await openWord(parts)
      for (const s of freshSums(after)) w.changed.push(s)
    }
    return { bytes: await parts.bytes(), ...out(w) }
  }
  if (what.letter) no('not-in-this-kind-of-file: a letter needs a Word file')
  if (kind === 'sheet') {
    const book = await openBook(parts)
    let w
    if (what.changes) w = await changeBook(book, what.changes)
    else { w = new SheetWork(book); w.fill(what.values); await w.finish() }
    const touched = w.changed.flatMap((c) => (/![A-Z]{1,3}\d+$/.test(c.place) ? [c.place] : []))
    for (const [s, list] of w.fresh) for (const f of list) for (const c of f.cells.keys()) touched.push(`${s.name}!${colName(c)}${w.moves.get(s).to(f.after) + f.i + 1}`)
    const work = await toWorkOut(parts, [...touched, ...w.sized])
    return { bytes: await parts.bytes(), ...out(w), ...work }
  }
  if (kind === 'slides') {
    const deck = await openSlides(parts)
    let w
    if (what.changes) w = await changeSlides(deck, what.changes)
    else { w = new SlideWork(deck); w.fill(what.values); await w.finish() }
    return { bytes: await parts.bytes(), ...out(w) }
  }
  return no('not-in-this-kind-of-file')
}
