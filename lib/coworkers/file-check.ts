/**
 * A file that was made is read back before anybody gets it (H-11). Code looks for what goes wrong in practice: parts left
 * empty, "TBD", broken figures, totals that are not the sum, names spelled another way than in the papers, words lost on
 * the way into the file, text that does not fit. It only tells; the coworker decides.
 */
import { brokenFigures } from './amounts'
import type { Block } from './office'
import { plainWords } from './quotes'
import { areasIn, Book, cellName, Fault, type Cell, type Sheet, type Value } from './sheet-math'
import { figure, isTotalRow, tableFaults, type Row } from './table-check'

export interface Checked { /** What is in it, counted. */ holds: string; faults: string[] }
export interface DocSpec { title?: string; letterhead?: { top: string; bottom: string } | null; blocks: readonly Block[] }
export interface SlidesSpec { title: string; slides: ReadonlyArray<{ title: string; points: readonly string[]; table: string[][] | null; notes: string; picture?: { file: string; caption: string } | null; chart?: { title: string; names: string[]; rows: Array<{ name: string; values: number[] }> } | null }> }
/** From the drawn pages of a PDF: words outside the page, and words on top of each other. */
export interface Layout { off: Array<{ page: number; text: string }>; over: Array<{ page: number; a: string; b: string }>; /** Pages with nothing on them. */ blank?: number[] }

const MOST_FAULTS = 15
const OPEN = new RegExp([
  '(?<![\\p{L}\\p{N}])(?:TBD|TBC|TBA|TODO|FIXME|X{3,})(?![\\p{L}\\p{N}])', 'lorem ipsum', '\\bto be (?:decided|confirmed|filled(?: in)?|added|updated|inserted)\\b',
  '\\[(?:insert|your|client|name|date|amount|address|project|company|enter|add|signature|phone|email|title|number|city|place|to be)\\b[^\\]\\n]{0,40}\\]', '<(?:insert|your|client|name|date|amount|project)\\b[^>\\n]{0,40}>', '\\{\\{[^}\\n]{1,60}\\}\\}',
  '\\b(?:undefined|NaN)\\b', '\\[object Object\\]', '\\bdd[/.-]mm[/.-]yy(?:yy)?\\b', '\\?{3,}', '(?:₹|\\bRs\\.?)\\s*(?:_{2,}|X{2,}|\\.{3,})', '#(?:REF!|DIV/0!|VALUE!|NAME\\?|N/A|NUM!)', '\\uFFFD',
].join('|'), 'giu')

const short = (s: string, most = 60): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > most ? `${t.slice(0, most)}…` : t }
const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`
const finish = (holds: string, faults: readonly string[]): Checked => { const all = [...new Set(faults)]; return { holds, faults: all.length > MOST_FAULTS ? [...all.slice(0, MOST_FAULTS), `and ${all.length - MOST_FAULTS} more`] : all } }

/** The places nobody filled in, as they stand in the text. */
export const openPlaces = (text: string): string[] => [...text.matchAll(OPEN)].map((m) => m[0])

/** What nobody finished, and figures that are broken, in any text. */
export function textFaults(text: string, where = ''): string[] {
  const at = where ? ` (${where})` : ''
  const open = [...text.matchAll(OPEN)].map((m) => { const [a, b] = [m.index, m.index + m[0].length]; return `left open: "${short(`${text.slice(Math.max(0, a - 25), a)}${m[0]}${text.slice(b, b + 15)}`)}"${at}` })
  return [...open.slice(0, 6), ...brokenFigures(text).slice(0, 5).map((f) => `the figure ${f} is not written right${at}`)]
}

/** Letters are compared without their order: a PDF gives Hindi back in the order it is drawn, not in the order it is written. */
const lettersOf = (s: string): Map<string, number> => { const m = new Map<string, number>(); for (const c of plainWords(s).replace(/[^\p{L}\p{M}\p{N}₹%]/gu, '')) m.set(c, (m.get(c) ?? 0) + 1); return m }
/** Letters that were given and did not arrive. */
export function lostLetters(given: string, back: string): string[] {
  const [want, have] = [lettersOf(given), lettersOf(back)]
  return [...want].filter(([c, n]) => (have.get(c) ?? 0) < n).map(([c]) => c)
}
function lost(given: readonly string[], back: string): string[] {
  const gone = lostLetters(given.join('\n'), back)
  if (gone.length === 0) return []
  const words = [...new Set(given.flatMap((g) => g.split(/\s+/)).filter((w) => gone.some((c) => plainWords(w).includes(c))))]
  return [`some letters did not arrive in the file or are shown wrongly: ${gone.slice(0, 10).join(' ')}, as in ${words.slice(0, 4).map((w) => `"${short(w, 30)}"`).join(', ')}`]
}

const wordsIn = (b: Block): string[] => (b.kind === 'heading' || b.kind === 'text' ? [b.text] : b.kind === 'list' ? [...b.items] : b.kind === 'table' ? b.rows.flat() : b.kind === 'picture' ? [b.caption] : [])

export function checkDoc(spec: DocSpec, back: { text: string; pages?: number; layout?: Layout }): Checked {
  const faults: string[] = []
  const blocks = spec.blocks
  blocks.forEach((b, i) => {
    if (b.kind === 'heading') {
      if (b.text.trim() === '') faults.push('a heading is empty')
      const next = blocks.slice(i + 1).find((x) => x.kind !== 'page-break')
      if (!next || (next.kind === 'heading' && next.level <= b.level)) faults.push(`there is nothing under the heading "${short(b.text)}"`)
      else if (next.kind !== 'heading' && next.kind !== 'picture' && wordsIn(next).every((w) => w.trim() === '')) faults.push(`there is nothing under the heading "${short(b.text)}"`)
    }
    if (b.kind === 'list' && b.items.some((x) => x.trim() === '')) faults.push('a list has an empty point')
  })
  const tables = blocks.filter((b) => b.kind === 'table')
  tables.forEach((t, i) => faults.push(...tableFaults(t.rows, tables.length > 1 ? `table ${i + 1}` : 'the table')))
  const all = [spec.title ?? '', spec.letterhead?.top ?? '', spec.letterhead?.bottom ?? '', ...blocks.flatMap(wordsIn)]
  for (const w of all) faults.push(...textFaults(w))
  faults.push(...lost([...blocks.flatMap(wordsIn), spec.title ?? ''], back.text), ...layoutFaults(back.layout), ...(back.layout?.blank ?? []).slice(0, 3).map((n) => `page ${n} is empty`))
  const words = blocks.flatMap(wordsIn).join(' ').split(/\s+/).filter(Boolean).length
  return finish([back.pages ? count(back.pages, 'page') : '', count(blocks.filter((b) => b.kind === 'heading').length, 'heading'), count(tables.length, 'table'), blocks.some((b) => b.kind === 'picture') ? count(blocks.filter((b) => b.kind === 'picture').length, 'picture') : '', count(words, 'word')].filter(Boolean).join(', '), faults)
}

export const layoutFaults = (l: Layout | undefined): string[] => (l ? [
  ...l.off.slice(0, 3).map((x) => `"${short(x.text)}" runs off page ${x.page}`),
  ...l.over.slice(0, 3).map((x) => `on page ${x.page} "${short(x.a, 30)}" and "${short(x.b, 30)}" lie on top of each other`),
] : [])

/** Slides are 13.33 by 7.5 inches; see `slides` in coworkers/office/box.mjs for the boxes the text goes into. */
const linesOf = (text: string, letters: number): number => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / letters)), 0)
export function checkSlides(spec: SlidesSpec, back: { text: string; pages?: number }): Checked {
  const faults: string[] = []
  spec.slides.forEach((s, i) => {
    const where = `slide ${i + 2} "${short(s.title, 40)}"`
    const table = s.table !== null && s.table.length > 0
    const points = s.points.filter((p) => p.trim() !== '')
    if (points.length < s.points.length) faults.push(`${where} has an empty point`)
    const beside = table || Boolean(s.picture) || Boolean(s.chart)
    if (points.length === 0 && !beside) faults.push(`${where} is empty: it has only a title`)
    if (linesOf(s.title, 62) > 2) faults.push(`the title of ${where} is too long for its place`)
    // Letters in a line and lines in the box, at the size the box writes them.
    const [letters, most] = beside ? [44, 16] : [85, 13]
    const lines = points.reduce((n, p) => n + linesOf(p, letters), 0)
    if (lines > most) faults.push(`the text of ${where} does not fit: about ${lines} lines, room for ${most}`)
    if (table) {
      const wide = (points.length > 0 ? 6.6 : 12.1) / s.table![0]!.length
      const high = s.table!.reduce((n, r) => n + 0.1 + 0.22 * Math.max(...r.map((c) => linesOf(c, Math.max(1, Math.floor((wide - 0.2) / 0.095))))), 0)
      if (high > 5.8) faults.push(`the table on ${where} is cut off at the bottom: ${count(s.table!.length, 'row')} do not fit`)
      faults.push(...tableFaults(s.table!, `the table on ${where}`))
    }
    for (const w of [s.title, ...s.points, ...(s.table ?? []).flat(), s.picture?.caption ?? '', s.chart?.title ?? '']) faults.push(...textFaults(w, where))
  })
  faults.push(...textFaults(spec.title), ...lost([spec.title, ...spec.slides.flatMap((s) => [s.title, ...s.points, ...(s.table ?? []).flat()])], back.text))
  if (back.pages !== undefined && back.pages !== spec.slides.length + 1) faults.push(`the file holds ${back.pages} slides, not ${spec.slides.length + 1}`)
  const [pictures, charts] = [spec.slides.filter((s) => s.picture).length, spec.slides.filter((s) => s.chart).length]
  const more = `${pictures > 0 ? `, ${count(pictures, 'picture')}` : ''}${charts > 0 ? `, ${count(charts, 'chart')}` : ''}`
  return finish(`${count(back.pages ?? spec.slides.length + 1, 'slide')} with the title slide, ${count(spec.slides.filter((s) => s.table?.length).length, 'table')}${more}`, faults)
}

const isFormula = (c: Cell | undefined): c is { formula: string } => typeof c === 'object' && c !== null
/** The answers of all formulas, in reading order, so a long chain is worked out from its start. */
export function workedOut(sheets: readonly Sheet[]): { book: Book; values: Value[][][] } {
  const book = new Book(sheets)
  return { book, values: sheets.map((s) => s.rows.map((r, i) => r.map((_, k) => book.value(s.name, i, k)))) }
}

export function checkBook(sheets: readonly Sheet[], back: { text: string }): Checked {
  const { book, values } = workedOut(sheets)
  const faults: string[] = []
  const unknown = new Set<string>()
  let formulas = 0
  sheets.forEach((s, n) => {
    const at = (r: number, c: number): string => (sheets.length > 1 ? `${cellName(r, c)} of "${s.name}"` : cellName(r, c))
    const seen = values[n]!
    s.rows.forEach((row, r) => row.forEach((cell, c) => {
      if (typeof cell === 'string') faults.push(...textFaults(cell, at(r, c)), ...asWords(s, seen, r, c, at(r, c)))
      if (!isFormula(cell)) return
      formulas += 1
      const v = seen[r]![c]!
      if (v instanceof Fault) {
        if (v.code === 'unknown') unknown.add(v.about)
        else faults.push(v.code === 'circle' ? `the formula in ${at(r, c)} goes round in a circle` : `the formula in ${at(r, c)} gives ${v.code}${v.about ? ` (${short(v.about)})` : ''}`)
        return
      }
      faults.push(...reachFaults(s, book, cell.formula, r, c, at(r, c)))
    }))
    const plain: Row[] = seen.map((r) => r.map((v) => (v instanceof Fault ? null : v)))
    // Cells with a faulty formula are told already; here they would look empty.
    const broken = seen.some((r) => r.some((v) => v instanceof Fault))
    if (plain.length > 0 && !broken) faults.push(...tableFaults(plain, sheets.length > 1 ? `the sheet "${s.name}"` : 'the sheet'))
    if (plain.every((r) => r.every((v) => v === null))) faults.push(`the sheet "${s.name}" is empty`)
  })
  faults.push(...lost(sheets.flatMap((s) => s.rows.flat().filter((c): c is string => typeof c === 'string')), back.text))
  const rows = sheets.map((s) => `"${s.name}" ${count(s.rows.length, 'row')}`).slice(0, 8).join(', ')
  return finish(`${count(sheets.length, 'sheet')}: ${rows}; ${count(formulas, 'formula')}${unknown.size > 0 ? `, not all worked out here (${[...unknown].slice(0, 4).join(', ')})` : ''}`, faults)
}

/** After a change in somebody's own sheet only what the change touched is looked at: the rest is as they made it. */
export function checkChanged(sheets: readonly Sheet[], old: ReadonlyArray<{ sheet: string; r: number; c: number }>, places: readonly string[]): string[] {
  const { book, values } = workedOut(sheets)
  const faults: string[] = []
  for (const o of old) {
    const n = sheets.findIndex((s) => s.name === o.sheet)
    const cell = sheets[n]?.rows[o.r]?.[o.c]
    const v = values[n]?.[o.r]?.[o.c]
    if (!isFormula(cell) || v === undefined) continue
    const at = sheets.length > 1 ? `${cellName(o.r, o.c)} of "${o.sheet}"` : cellName(o.r, o.c)
    if (v instanceof Fault) { if (v.code !== 'unknown') faults.push(v.code === 'circle' ? `the formula in ${at} goes round in a circle` : `the formula in ${at} gives ${v.code}`) } else faults.push(...reachFaults(sheets[n]!, book, cell.formula, o.r, o.c, at))
  }
  sheets.forEach((s, n) => s.rows.forEach((r, i) => r.forEach((c, k) => { if (typeof c === 'string' && places.includes(`${s.name}!${cellName(i, k)}`)) faults.push(...asWords(s, values[n]!, i, k, `${cellName(i, k)} of "${s.name}"`)) })))
  return [...new Set(faults)].slice(0, MOST_FAULTS)
}

/** "1,200" typed as words between numbers: no sum counts it, and nobody sees why. */
function asWords(s: Sheet, seen: readonly Value[][], r: number, c: number, at: string): string[] {
  const cell = s.rows[r]![c] as string
  if (r === 0 || figure(cell) === null) return []
  const others = seen.filter((_, i) => i > 0 && i !== r).map((row) => row[c]).filter((v) => typeof v === 'number').length
  return others >= 2 ? [`${at} holds "${short(cell, 20)}" as words, so no sum counts it: give it as a number`] : []
}

/** A sum that stops too early or begins too late, and a formula that looks at an empty cell. */
function reachFaults(s: Sheet, book: Book, formula: string, r: number, c: number, at: string): string[] {
  const out: string[] = []
  const number = (i: number, k: number): boolean => typeof book.value(s.name, i, k) === 'number'
  const total = (i: number): boolean => isTotalRow((s.rows[i] ?? []).map((x) => (isFormula(x) ? null : x)))
  for (const a of areasIn(formula, s.name)) {
    if (a.sheet.toLowerCase() !== s.name.toLowerCase()) continue
    if (a.r1 === a.r2 && a.c1 === a.c2) { if (book.value(s.name, a.r1, a.c1) === null) out.push(`the formula in ${at} uses ${cellName(a.r1, a.c1)}, which is empty`); continue }
    if (!/\bSUM\s*\(/i.test(formula) || a.c1 !== a.c2 || a.c1 !== c || a.r2 >= r || a.r2 > 1_000_000) continue
    const missed = Array.from({ length: r - a.r2 - 1 }, (_, i) => a.r2 + 1 + i).filter((i) => number(i, c) && !total(i))
    if (missed.length > 0) out.push(`the sum in ${at} stops at ${cellName(a.r2, c)}, but figures stand down to ${cellName(missed.at(-1)!, c)}`)
    let first = a.r1
    while (first > 1 && number(first - 1, c) && !total(first - 1)) first--
    if (first < a.r1) out.push(`the sum in ${at} begins at ${cellName(a.r1, c)}, but figures stand from ${cellName(first, c)}`)
  }
  return out
}

/** Names and codes that stand in the new file one letter away from how the papers of this job write them. */
export function nameSlips(made: string, papers: string): string[] {
  const words = (t: string): Map<string, { n: number; small: boolean; as: string }> => {
    const m = new Map<string, { n: number; small: boolean; as: string }>()
    for (const [w] of t.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-/][\p{L}\p{N}]+)*/gu)) {
      const k = w.toLowerCase()
      const had = m.get(k) ?? { n: 0, small: false, as: w }
      had.n += 1
      if (w[0] === k[0] && /^\p{Ll}/u.test(w)) had.small = true
      m.set(k, had)
    }
    return m
  }
  const [mine, theirs] = [words(made), words(papers)]
  const name = (x: { small: boolean; as: string }): boolean => !x.small && /^\p{Lu}/u.test(x.as)
  const byFirst = new Map<string, string[]>()
  for (const [k, x] of theirs) if (name(x)) byFirst.set(k[0]!, [...(byFirst.get(k[0]!) ?? []), k])
  const out: string[] = []
  for (const [k, x] of mine) {
    if (!name(x) || theirs.has(k)) continue
    const code = /\d/.test(k)
    // A letter more or less at the end is most often only another form of the word.
    const near = (byFirst.get(k[0]!) ?? []).find((o) => !mine.has(o) && /\d/.test(o) === code && (code ? sameLetters(k, o) : k.length >= 5 && !/^(?:s|es|ed|ing|'s|d|r|er|ly|al)$/.test(k.startsWith(o) ? k.slice(o.length) : o.startsWith(k) ? o.slice(k.length) : '-') && apart(k, o) <= (k.length >= 9 ? 2 : 1)))
    if (near) out.push(`"${x.as}" is spelled "${theirs.get(near)!.as}" in the papers of this job`)
  }
  return out.slice(0, 5)
}
const sameLetters = (a: string, b: string): boolean => a.length === b.length && a.length >= 4 && [...a].sort().join('') === [...b].sort().join('')
/** Letters to change, add, take out or swap. More than two is "far". */
function apart(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let [before, row] = [[] as number[], Array.from({ length: b.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j]!, before[j - 2]! + 1)
    }
    before = row
    row = next
  }
  return row[b.length]!
}
