/** The citation objects of an answer, built from the passages it actually cited (never all of those retrieved). */
import type { RagPassage } from '../answer'
import { validateCitations } from '../answer-v2/citations'
import { pageLabel, resolvePage, type PageMap } from './page-map'

export const QUOTE_MAX = 240

export interface Edition { year: number | null; date: string | null; status: string | null; superseded: boolean; label: string }
export interface Citation {
  /** The [n] the answer cites it by. */
  n: number
  file: string
  path: string
  edition: Edition
  page: number | null
  pageEnd: number | null
  /** "page 18", "pages 18-19" or "page n/a". */
  pageLabel: string
  /** Verbatim from the passage, at most QUOTE_MAX characters. */
  quote: string
  score: number
  /** {pdf, page, bbox} when the payload carries it (Step 5 index). */
  anchor?: unknown
}

type Edit = Pick<RagPassage, 'year' | 'docDate' | 'docStatus' | 'superseded'>

export function editionOf(p: Edit): Edition {
  const year = p.year ?? null, date = p.docDate ?? null, status = p.docStatus && p.docStatus !== 'unknown' ? p.docStatus : null
  const parts = [year ? String(year) : null, date ? `dated ${date}` : null, status, p.superseded ? 'superseded' : null].filter(Boolean)
  return { year, date, status, superseded: !!p.superseded, label: parts.length ? parts.join(', ') : 'edition n/a' }
}

const NUM = /\d[\d,]*(?:\.\d+)?/g
const WORD = /[\p{L}\p{M}]{4,}/gu

/** The sentences of the answer that cite [n] (the whole answer when none do). */
function citingText(answer: string, n: number): string {
  const re = new RegExp(`\\[${n}\\]`)
  const parts = answer.split(/\n+|(?<=[.;])\s+/).filter((s) => re.test(s))
  return parts.length ? parts.join(' ') : answer
}

/** Segments of a passage with positions: lines, long lines cut at sentence ends. */
function segments(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  for (const line of text.matchAll(/[^\n]+/g)) {
    const at = line.index!
    if (line[0].length <= QUOTE_MAX) { out.push({ start: at, end: at + line[0].length }); continue }
    for (const s of line[0].matchAll(/[^.;]+(?:[.;]+|$)/g)) out.push({ start: at + s.index!, end: at + s.index! + s[0].length })
  }
  return out.filter((s) => text.slice(s.start, s.end).trim().length > 0)
}

/** A verbatim slice of the passage, at most QUOTE_MAX chars: the lines holding the figures and words of the sentences citing it. */
export function quoteFor(answer: string, n: number, p: Pick<RagPassage, 'text' | 'matchedRow'>): string {
  const text = p.text
  const cite = citingText(answer, n).replace(/\[\d{1,3}\]/g, ' ')
  const figures = new Set((cite.match(NUM) ?? []).map((x) => x.replace(/,/g, '')))
  const words = new Set((cite.toLowerCase().match(WORD) ?? []))
  const segs = segments(text)
  if (!segs.length) return ''
  let best = 0, bestScore = -1
  segs.forEach((s, i) => {
    const t = text.slice(s.start, s.end)
    let sc = 0
    for (const f of t.match(NUM) ?? []) if (figures.has(f.replace(/,/g, ''))) sc += 3
    for (const w of t.toLowerCase().match(WORD) ?? []) if (words.has(w)) sc += 1
    if (p.matchedRow && t.includes(p.matchedRow.trim())) sc += 5
    if (sc > bestScore) { best = i; bestScore = sc }
  })
  let { start, end } = segs[best]!
  for (let i = best + 1; i < segs.length && segs[i]!.end - start <= QUOTE_MAX; i++) end = segs[i]!.end
  let q = text.slice(start, end).trim()
  if (q.length > QUOTE_MAX) {
    const cut = q.slice(0, QUOTE_MAX - 1)
    q = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), QUOTE_MAX / 2)).trimEnd()}…`
  }
  return q
}

/** The passages the answer cited, in citation order, as citation objects. `passages[n - 1]` is [n]. */
export function buildCitations(answer: string, passages: RagPassage[], pageMap: PageMap | null, shown: number = passages.length): Citation[] {
  const { cited } = validateCitations(answer, Math.min(shown, passages.length))
  return cited.map((n) => {
    const p = passages[n - 1]!
    const pg = resolvePage(p, pageMap)
    const anchor = (p as { anchor?: unknown }).anchor
    return {
      n, file: p.fileName, path: p.path, edition: editionOf(p),
      page: pg.page, pageEnd: pg.pageEnd, pageLabel: pageLabel(pg.page, pg.pageEnd),
      quote: quoteFor(answer, n, p), score: p.score,
      ...(anchor !== undefined ? { anchor } : {}),
    }
  })
}
