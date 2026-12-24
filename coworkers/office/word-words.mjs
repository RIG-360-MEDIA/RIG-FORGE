/** Finds words in a text the way a reader would, and writes new words into the pieces they are split over. */
import { esc, no } from './parts.mjs'

/** Signs that look the same count as the same: a fixed blank, curly quotes, long dashes. */
const SAME = { '\u00A0': ' ', '\u2007': ' ', '\u202F': ' ', '\u2009': ' ', '\t': ' ', '\n': ' ', '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u2010': '-', '\u2011': '-', '\u2013': '-', '\u2014': '-', '\u2212': '-' }
const HIDDEN = /[\u00AD\u200B-\u200F\u2060\uFEFF]/
/** The text in one spelling (Hindi letters can be written in two ways), and for each sign where it came from. */
function spelled(text) {
  let out = ''
  const at = []
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i))
    if (!HIDDEN.test(c)) {
      const d = SAME[c] ?? c.normalize('NFD')
      // Several blanks in a row are one.
      if (!(d === ' ' && out.endsWith(' '))) for (let k = 0; k < d.length; k++) { out += d[k]; at.push(i) }
    }
    i += c.length
  }
  at.push(text.length)
  return { out, at }
}
const LETTER = /[\p{L}\p{M}\p{N}]/u
/** Every place where the words stand as whole words: "15" is not found in "150", nor "art" in "part". */
export function findWords(text, want) {
  const a = spelled(text)
  const b = spelled(want).out.trim()
  if (b === '') return []
  const out = []
  for (let i = a.out.indexOf(b); i >= 0; i = a.out.indexOf(b, i + 1)) {
    const end = i + b.length
    const [before, after] = [a.out[i - 1] ?? '', a.out[end] ?? '']
    if (LETTER.test(b[0]) && LETTER.test(before)) continue
    if (LETTER.test(b.at(-1)) && LETTER.test(after)) continue
    if (/^\p{M}/u.test(after)) continue
    // 50 is not found in 1,50,000 or in 50.5.
    if (/^\d/.test(b) && /\d[.,]$/.test(a.out.slice(0, i))) continue
    if (/\d$/.test(b) && /^[.,]\d/.test(a.out.slice(end))) continue
    const last = a.at[end - 1]
    out.push({ from: a.at[i], to: last + String.fromCodePoint(text.codePointAt(last)).length })
    i = end - 1
  }
  return out
}
/** Two texts that a reader takes for the same. */
export const sameWords = (a, b) => spelled(a).out.trim().toLowerCase() === spelled(b).out.trim().toLowerCase()

/** Words as Word writes them: a new line and a tab are signs of their own. */
export function runText(w, text) {
  if (text === '') return ''
  return text.split(/(\n|\t)/).map((x) => (x === '\n' ? `<${w('w:br')}/>` : x === '\t' ? `<${w('w:tab')}/>` : x === '' ? '' : `<${w('w:t')} xml:space="preserve">${esc(x)}</${w('w:t')}>`)).join('')
}

/**
 * Writes changes into the pieces of one line. Each new text takes the look of the first piece it stands in; the pieces
 * around it are not touched. `edits`: { from, to, text } in letters of the whole line.
 */
export function rewrite(line, edits, cuts, write) {
  const list = [...edits].sort((a, b) => a.from - b.from || a.to - b.to)
  for (const [i, e] of list.entries()) if (i > 0 && e.from < list[i - 1].to) no('two-changes-at-one-place')
  const home = new Map()
  for (const e of list) {
    const over = line.pieces.map((p, i) => i).filter((i) => (e.from === e.to ? line.pieces[i].from <= e.from && line.pieces[i].to >= e.from : line.pieces[i].from < e.to && line.pieces[i].to > e.from))
    const first = over.find((i) => line.pieces[i].kind === 'words') ?? over[0]
    if (first === undefined) return false
    home.set(e, first)
  }
  for (const [i, p] of line.pieces.entries()) {
    const here = list.filter((e) => home.get(e) === i || (e.from < p.to && e.to > p.from))
    if (here.length === 0) continue
    let out = ''
    let at = p.from
    for (const e of here) {
      const [from, to] = [Math.max(p.from, Math.min(e.from, p.to)), Math.max(p.from, Math.min(e.to, p.to))]
      if (from > at) out += p.text.slice(at - p.from, from - p.from)
      if (home.get(e) === i) out += e.text
      at = Math.max(at, to)
    }
    out += p.text.slice(at - p.from)
    if (out === p.text) continue
    cuts.put(p.node.from, p.node.to, write(out, p))
  }
  return true
}
