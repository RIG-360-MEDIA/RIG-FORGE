/**
 * Splits a long document into its chapters by its own headings, and each chapter into parts a small model can read at
 * once. Every part knows on which pages it stands. Plain code: the same document is always split the same way.
 */
export interface Part { chapter: string; /** 1, 2 … when one chapter has more than one part. */ piece: number; pieces: number; from: number; to: number; text: string }
export interface Split { parts: Part[]; pages: number; /** False: the file has no pages, so its text is counted in pieces of equal length instead. */ real: boolean }

/** About 3,000 tokens: with its answer it takes a tenth of what the model can hold. */
const PART = 9_000
/** A chapter shorter than this shares a part with the next one. */
const SHORT = 700
/** For files without pages. */
const PIECE = 3_000
export const MAX_PARTS = 160
const MARK = /^\[page (\d+)\]$/

interface Line { text: string; page: number }

function linesOf(text: string): { lines: Line[]; pages: number; real: boolean } {
  const all = text.replace(/\r\n?/g, '\n').split('\n')
  if (all.some((l) => MARK.test(l.trim()))) {
    let page = 1
    const lines: Line[] = []
    for (const l of all) {
      const m = MARK.exec(l.trim())
      if (m) page = Number(m[1])
      else lines.push({ text: l.trimEnd(), page })
    }
    return { lines, pages: Math.max(...lines.map((l) => l.page), 1), real: true }
  }
  let seen = 0
  // One long line without a break is cut, or it would be one huge piece.
  const lines = all.flatMap((l) => l.match(/[^]{1,800}(?:\s|$)|[^]{1,800}/g) ?? ['']).map((t): Line => { const at = { text: t.trimEnd(), page: Math.floor(seen / PIECE) + 1 }; seen += t.length + 1; return at })
  return { lines, pages: lines.at(-1)?.page ?? 1, real: false }
}

const NAMED = /^(?:chapter|part|section|schedule|annexure|annex|appendix|अध्याय|भाग|अनुसूची|परिशिष्ट|खंड|खण्ड)\s*[-–:.]?\s*(?:[\d०-९]{1,3}|[ivxlc]{1,6}|[a-z])(?![\p{L}\p{N}])/iu
const NUMBERED = /^([\d०-९]{1,2})(?:\.0)?[.)]?\s+(?=[\p{Lu}\p{Script=Devanagari}])[^.:;]{3,90}$/u
const digit = (s: string): number => Number(s.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d))))
const loud = (t: string): boolean => { const letters = t.match(/\p{L}/gu) ?? []; return letters.length >= 6 && t.length <= 90 && letters.every((c) => c === c.toUpperCase() && c !== c.toLowerCase()) && t.trim().split(/\s+/).length >= 2 }

/** A list of contents names every chapter without holding any. */
function contentsPages(lines: readonly Line[]): Set<number> {
  const n = new Map<number, number>()
  for (const l of lines) if (/(?:\.{3,}|…|\s{3,}|\t)\s*[\d०-९]{1,4}$/.test(l.text)) n.set(l.page, (n.get(l.page) ?? 0) + 1)
  return new Set([...n].filter(([, many]) => many >= 4).map(([p]) => p))
}

/** What stands at the top or foot of many pages is no heading. */
function repeated(lines: readonly Line[]): Set<string> {
  const on = new Map<string, Set<number>>()
  for (const l of lines) { const t = l.text.trim().toLowerCase(); if (t && t.length <= 120) on.set(t, (on.get(t) ?? new Set()).add(l.page)) }
  return new Set([...on].filter(([, p]) => p.size >= 3).map(([t]) => t))
}

/** The lines where a chapter begins. The strongest kind of heading the document uses counts, not a mix. */
function heads(lines: readonly Line[]): number[] {
  const skip = contentsPages(lines)
  const often = repeated(lines)
  const may = lines.map((l, i) => ({ i, t: l.text.trim(), page: l.page })).filter((x) => x.t !== '' && !skip.has(x.page) && !often.has(x.t.toLowerCase()))
  const listed = may.map((x) => NUMBERED.test(x.t))
  const named = may.filter((x) => x.t.length <= 120 && NAMED.test(x.t) && !/[.;,]$/.test(x.t)).map((x) => x.i)
  if (named.length >= 2) return named
  // 1, 2, 3 in this order. Numbered lines right under each other are a list inside a chapter, not chapters.
  const numbered: number[] = []
  let next = 1
  for (const [k, x] of may.entries()) { const m = listed[k - 1] || listed[k + 1] ? null : NUMBERED.exec(x.t); if (m && digit(m[1]!) === next) { numbered.push(x.i); next += 1 } }
  if (numbered.length >= 3) return numbered
  const caps = may.filter((x) => loud(x.t)).map((x) => x.i)
  return caps.length >= 2 ? caps : []
}

const titleAt = (lines: readonly Line[], at: number): string => {
  const own = lines[at]!.text.trim().replace(/\s+/g, ' ')
  // "CHAPTER 4" alone: its name stands on the next line.
  const after = lines.slice(at + 1, at + 4).find((l) => l.text.trim() !== '')?.text.trim().replace(/\s+/g, ' ') ?? ''
  return (own.length <= 16 && NAMED.test(own) && after !== '' && after.length <= 90 && !/[.;,]$/.test(after) ? `${own}: ${after}` : own).slice(0, 140)
}

const words = (ls: readonly Line[], real: boolean): string => {
  let page = -1
  const out: string[] = []
  for (const l of ls) { if (l.page !== page) { page = l.page; out.push(`[${real ? 'page' : 'piece'} ${page}]`) } out.push(l.text) }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
const size = (ls: readonly Line[]): number => ls.reduce((n, l) => n + l.text.length + 1, 0)

/** Cuts at the end of a page when it can, else between two lines. */
function pieces(ls: readonly Line[]): Line[][] {
  if (size(ls) <= PART) return [[...ls]]
  const out: Line[][] = []
  let now: Line[] = []
  let n = 0
  for (const [i, l] of ls.entries()) {
    const page = i > 0 && ls[i - 1]!.page !== l.page
    let rest = 0
    if (page) for (let k = i; k < ls.length && ls[k]!.page === l.page; k++) rest += ls[k]!.text.length + 1
    if (now.length > 0 && (n + l.text.length + 1 > PART || (page && n > PART / 3 && n + rest > PART))) { out.push(now); now = []; n = 0 }
    now.push(l)
    n += l.text.length + 1
  }
  return now.length > 0 ? [...out, now] : out
}

/** null: there is nothing to read, or it is too long to learn at once. */
export function splitDocument(text: string): Split | 'nothing-to-read' | 'too-long' {
  const { lines, pages, real } = linesOf(text)
  if (lines.filter((l) => /[\p{L}\p{N}]/u.test(l.text) && !/^\((?:no text on this page|most of this page is|read from a scan|a drawing made of lines|the picture of this page|an empty page|a picture without words)/.test(l.text)).length < 3) return 'nothing-to-read'
  const at = heads(lines)
  const often = repeated(lines)
  // The line at the top of every page goes with the chapter that begins under it, or the one before would reach a page too far.
  const topOf = (i: number): number => { let k = i; while (k > 0 && lines[k - 1]!.page === lines[i]!.page && (lines[k - 1]!.text.trim() === '' || often.has(lines[k - 1]!.text.trim().toLowerCase()))) k -= 1; return k }
  // A short beginning goes with the first chapter.
  const before = at.length === 0 || size(lines.slice(0, at[0])) > SHORT
  const starts = [...(before ? [{ from: 0, title: 'Beginning' }] : []), ...at.map((i, k) => ({ from: k === 0 && !before ? 0 : topOf(i), title: titleAt(lines, i) }))]
  const chapters = starts.map((s, k) => ({ title: s.title, lines: lines.slice(s.from, starts[k + 1]?.from ?? lines.length) }))
  const joined: typeof chapters = []
  for (const c of chapters) {
    const last = joined.at(-1)
    if (last && size(last.lines) < SHORT && size(last.lines) + size(c.lines) <= PART) joined[joined.length - 1] = { title: `${last.title}; ${c.title}`.slice(0, 200), lines: [...last.lines, ...c.lines] }
    else joined.push(c)
  }
  const named = at.length > 0
  const parts = joined.flatMap((c) => { const ps = pieces(c.lines); return ps.map((p, k): Part => ({ chapter: named ? c.title : `${real ? 'Pages' : 'Pieces'} ${p[0]!.page} to ${p.at(-1)!.page}`, piece: named ? k + 1 : 1, pieces: named ? ps.length : 1, from: p[0]!.page, to: p.at(-1)!.page, text: words(p, real) })) }).filter((p) => /[\p{L}\p{N}]{2}/u.test(p.text.replace(/\[(?:page|piece) \d+\]/g, '')))
  return parts.length > MAX_PARTS ? 'too-long' : { parts, pages, real }
}

/** The words of one page, from the parts it stands in. */
export function pageOf(parts: ReadonlyArray<Pick<Part, 'text'>>, page: number): string {
  const re = /\[(?:page|piece) (\d+)\]\n?/g
  return parts.flatMap((p) => { const cuts = [...p.text.matchAll(re)]; return cuts.filter((m) => Number(m[1]) === page).map((m) => p.text.slice(m.index + m[0].length, cuts[cuts.indexOf(m) + 1]?.index ?? p.text.length).trim()) }).filter(Boolean).join('\n')
}
