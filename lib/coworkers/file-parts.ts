/** Cuts the words of a file into small parts that know their page, and finds the parts where an answer may stand. Plain counting: no model, no clock, no chance. */
import { familyOf } from './file-kinds'
import { plainWords } from './quotes'
import { partEnd } from './words'

export interface FileText { id: string; name: string; type: string; text: string }
export interface Section { place: string; from: number; to: number }
export interface Part extends Section { file: number }

const PART_CHARS = 1000
/** An answer that stands over the edge of two parts is then whole in one of them. */
const OVERLAP = 160
/** Written by our own reader of the file (coworkers/office/box.mjs), in this order, one for each page. */
const MARK: Record<string, RegExp> = { pdf: /^\[page (\d+)\]$/gm, slides: /^\[slide (\d+)\]$/gm, sheet: /^\[sheet (.+)\]$/gm }
export const NO_TEXT = '(no text on this page: a scan or a drawing)'
export const PART_TEXT = '(most of this page is a picture that is not read yet)'
/** Some words of a page are small pictures (coworkers/office/line-pictures.mjs). Behind it stand the number of the place and a bracket. */
export const LINE_TEXT = '(words in a picture, not read yet: '
export const LINES_READ = '(some words of this page were read from small pictures: a figure or a name may be wrong)'
/** Written over the first two when the page was looked at (scans.ts). */
export const SCANNED = '(read from a scan: a figure or a name may be wrong)'
export const LINES_ONLY = '(a drawing made of lines: words on it cannot be read here)'
export const NO_OPEN = '(the picture of this page cannot be opened)'

/** The pages, slides or sheets of a file; for Word the parts under each heading; for plain text one part. */
export function sectionsOf(f: FileText): Section[] {
  const family = familyOf(f.type) ?? ''
  const mark = MARK[family]
  if (!mark) return family === 'word' || f.type === 'md' ? underHeadings(f.text) : [{ place: '', from: 0, to: f.text.length }]
  const word = family === 'pdf' ? 'page' : family === 'slides' ? 'slide' : 'sheet'
  const found: Array<{ place: string; at: number }> = []
  for (const m of f.text.matchAll(mark)) {
    // A line that only looks like a page mark, written inside the file, is not the next page.
    if (family !== 'sheet' && Number(m[1]) !== found.length + 1) continue
    found.push({ place: `${word} ${m[1]!.slice(0, 60)}`, at: m.index })
  }
  return found.length === 0 ? [{ place: '', from: 0, to: f.text.length }] : found.map((x, i) => ({ place: x.place, from: x.at, to: found[i + 1]?.at ?? f.text.length }))
}
function underHeadings(text: string): Section[] {
  const heads = [...text.matchAll(/^#{1,6} +(.+)$/gm)].map((m) => ({ place: `under "${m[1]!.trim().slice(0, 80)}"`, at: m.index }))
  const start = heads[0]?.at === 0 ? [] : [{ place: 'at the start', at: 0 }]
  const all = [...start, ...heads]
  return all.map((h, i) => ({ place: h.place, from: h.at, to: all[i + 1]?.at ?? text.length }))
}

export function cutParts(files: readonly FileText[]): Part[] {
  return files.flatMap((f, file) => sectionsOf(f).flatMap((s) => {
    const out: Part[] = []
    for (let at = s.from; at < s.to;) {
      const end = Math.min(s.to, partEnd(f.text, at, PART_CHARS))
      if (f.text.slice(at, end).trim() !== '') out.push({ file, place: s.place, from: out.length > 0 ? backTo(f.text, at, s.from) : at, to: end })
      at = Math.max(end, at + 1)
    }
    return out
  }))
}
/** A little of what stood before, from the start of a word. */
function backTo(text: string, at: number, least: number): number {
  const from = Math.max(least, at - OVERLAP)
  const gap = text.slice(from, at).search(/\s/)
  return gap < 0 ? at : from + gap + 1
}

const SMALL = new Set('a an the of is are was were be been do does did what which who whom whose when where why how much many for in on at to from by with and or not it its this that these those there any all can may must should will shall has have had as if than then so about under into per we us our you your they their i me my please tell give find file files document say says said mention mentioned kya hai hain ka ki ke ko se me mein par aur ya kitna kitni kitne kab kaun kahan ye yeh wo woh का की के को से में पर और या है हैं क्या कितना कितनी कितने कब कौन कहाँ कहां यह वह ये वे इस उस'.split(' '))
/** Words by their stem, so "penalties" finds "penalty". Numbers without commas. */
export function stems(text: string): string[] {
  return (plainWords(text).replace(/(\d),(?=\d)/g, '$1').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !SMALL.has(w)).map(stem)
}
function stem(w: string): string {
  if (w.length < 5 || !/^[a-z]+$/.test(w)) return w
  const base = w.replace(/ies$/, 'y').replace(/(?:ments?|ing|ed|es|s)$/, '')
  return base.length >= 3 ? base.replace(/([a-z])\1$/, '$1').replace(/e$/, '') : w
}

const ASKS_FIGURE = /(?<![\p{L}\p{M}])(?:how (?:much|many|long|often|high|deep|wide|big|far|old)|when|date|day|time|rate|amount|cost|price|fee|value|percent\w*|number|size|area|height|width|depth|thick\w*|period|deadline|limit|minimum|maximum|kab|kitn[aei]|tareekh|tarikh|कब|कितन[ािीे]|तारीख|तिथि|राशि|दर|मूल्य|अवधि)(?![\p{L}\p{M}])|%/iu

export interface Ranked { part: number; score: number }
/** The parts that fit best first. Rare words count more than common ones, and long parts do not win by being long. */
export class PartSearch {
  private readonly counts: Array<Map<string, number>>
  private readonly sizes: number[]
  private readonly holds = new Map<string, number>()
  private readonly mean: number

  constructor(files: readonly FileText[], private readonly parts: readonly Part[]) {
    this.counts = parts.map((p) => {
      const c = new Map<string, number>()
      // The heading or sheet it stands under says what a part is about.
      for (const w of stems(`${p.place} ${files[p.file]!.text.slice(p.from, p.to)}`)) c.set(w, (c.get(w) ?? 0) + 1)
      return c
    })
    this.sizes = this.counts.map((c) => [...c.values()].reduce((n, x) => n + x, 0))
    this.mean = Math.max(1, this.sizes.reduce((n, x) => n + x, 0) / Math.max(1, parts.length))
    for (const c of this.counts) for (const w of c.keys()) this.holds.set(w, (this.holds.get(w) ?? 0) + 1)
  }

  best(question: string, other: readonly string[]): Ranked[] {
    const [asked, more] = [new Set(stems(question)), new Set(other.flatMap(stems))]
    const words = [...new Set([...asked, ...more])]
    const figure = ASKS_FIGURE.test(question)
    return this.counts.map((c, part): Ranked => {
      let score = 0
      for (const w of words) {
        const n = c.get(w)
        if (!n) continue
        const rare = Math.log(1 + (this.parts.length - this.holds.get(w)! + 0.5) / (this.holds.get(w)! + 0.5))
        score += rare * (n * 2.2) / (n + 1.2 * (0.25 + 0.75 * (this.sizes[part]! / this.mean)))
      }
      // "How much" is answered where a figure stands.
      return { part, score: figure && score > 0 && [...c.keys()].some((w) => /^\d/.test(w)) ? score * 1.25 : score }
    }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.part - b.part)
  }
}

/** The pages of a PDF on which one of these marks stands. */
export const pagesWith = (f: Pick<FileText, 'type' | 'text'>, ...marks: readonly string[]): number[] => (f.type !== 'pdf' ? [] : sectionsOf({ id: '', name: '', ...f }).filter((s) => { const t = f.text.slice(s.from, s.to); return marks.some((m) => t.includes(m)) }).map((s) => Number(s.place.slice(5))))
/** "3, 7 to 12" */
export function pageRuns(pages: readonly number[]): string {
  const runs: Array<[number, number]> = []
  for (const n of pages) { const last = runs.at(-1); if (last && last[1] === n - 1) last[1] = n; else runs.push([n, n]) }
  return runs.slice(0, 20).map(([a, b]) => (a === b ? `${a}` : `${a} to ${b}`)).join(', ')
}
