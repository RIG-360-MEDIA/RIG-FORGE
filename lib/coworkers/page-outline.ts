/**
 * A long page or paper comes in parts. With the first part go the headings of all that follows, each with the place where it
 * begins, and the last lines (R37, S7): so the right part of a long tender can be opened at once. Found by plain rules in
 * the text itself. Pure: used for web pages, and fit for any long text.
 */
export interface Heading { title: string; from: number }

/** Fewer headings than FEW say too little about a long text. */
const [MOST, FEW, TITLE, LONGEST, END] = [20, 4, 70, 140, 300]
const MARKED = /^(#{1,6})\s+(.+)$/
const NAMED = /^(?:section|chapter|part|annex(?:ure)?|appendix|schedule|form|clause|article|volume|खंड|खण्ड|अध्याय|भाग|परिशिष्ट|अनुलग्नक|अनुसूची)\s*[-–:.]?\s*(?:[ivxlc]{1,6}|[a-z]|[\d०-९]{1,3}(?:\.\d{1,3})*)(?![\p{L}\p{M}\d])/iu
/** With a dot or a bracket, else "15 January 2027" would be a heading. */
const NUMBERED = /^[\d०-९]{1,2}(?:[.)]|(?:\.[\d०-९]{1,2}){1,3}[.)]?)\s+(\p{Lu}|\p{Lo})/u
/** A line of a table of contents: the heading itself comes later. */
const IN_CONTENTS = /\.{3,}|…\s*\d|\S\s+\d{1,3}\s*$/

/** 1 for the highest level, 0 for no heading. */
function levelOf(line: string): number {
  const m = MARKED.exec(line)
  if (m) return m[1]!.length
  if (line.length > LONGEST || line.includes(' | ')) return 0
  if (NAMED.test(line)) return 2
  const words = line.split(/\s+/).length
  if (words > 14 || /[.,;।]$/.test(line)) return 0
  if (NUMBERED.test(line)) return 2 + Math.min(3, (line.match(/^[\d.०-९]+/)![0].match(/\.[\d०-९]/g) ?? []).length)
  const letters = line.replace(/[^\p{L}]/gu, '')
  return words >= 2 && letters.length >= 8 && letters === letters.toUpperCase() && letters !== letters.toLowerCase() ? 3 : 0
}
const plain = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()

/** Headings that begin at `from` or later. When there are too many, the higher ones stay. */
export function headingsAfter(text: string, from: number): Heading[] {
  const all: Array<Heading & { level: number }> = []
  for (let at = 0; at < text.length;) {
    const nl = text.indexOf('\n', at)
    const end = nl < 0 ? text.length : nl
    const line = text.slice(at, Math.min(end, at + 400)).trim()
    const level = line.length >= 3 ? levelOf(line) : 0
    const title = line.replace(/^#+\s*/, '').replace(/ ?\[\d+\]/g, '').replace(/\s+/g, ' ')
    if (level > 0 && /\p{L}{2}/u.test(title) && (line.startsWith('#') || !IN_CONTENTS.test(line.replace(NAMED, '')))) all.push({ title: title.slice(0, TITLE), from: at, level })
    at = end + 1
  }
  // The same words again and again are the head of every sheet. Twice: once in the contents, once where it stands.
  const seen = new Map<string, number>()
  for (const h of all) seen.set(plain(h.title), (seen.get(plain(h.title)) ?? 0) + 1)
  const last = new Map(all.map((h) => [plain(h.title), h.from]))
  const own = all.filter((h) => h.from >= from && seen.get(plain(h.title))! < 3 && last.get(plain(h.title)) === h.from)
  let kept = own
  for (let level = 6; level > 1 && kept.length > MOST; level--) {
    const higher = kept.filter((h) => h.level < level)
    if (higher.length < FEW) break
    kept = higher
  }
  // Still too many of one level: spread over the whole text, not only its beginning.
  if (kept.length > MOST) kept = Array.from({ length: MOST }, (_, i) => kept[Math.floor((i * kept.length) / MOST)]!)
  return kept.map(({ title, from: place }) => ({ title, from: place }))
}

/** The last lines: dates, names and signatures often stand there. */
export function endOf(text: string, from: number): Heading | null {
  const at = Math.max(from, text.length - END)
  const nl = text.indexOf('\n', at)
  const start = at > from && nl >= 0 && nl < text.length - 40 ? nl + 1 : at
  const last = text.slice(start).replace(/\s+/g, ' ').trim()
  return last === '' ? null : { title: `The end: ${last}`, from: start }
}
export const restOf = (text: string, from: number): Heading[] => { const e = endOf(text, from); return [...headingsAfter(text, from), ...(e ? [e] : [])] }

const [MOST_PLACES, BEFORE, AFTER, LONGEST_PLACE] = [12, 200, 500, 1500]
/**
 * Every place where words stand, with some text around each and where that begins. Case, line ends and the marks between
 * words do not count: "Table I" is also "TABLE-I". A short last word must end there, else "Table I" would be "Table is".
 */
export function placesOf(text: string, words: string): { text: string; found: number } {
  const parts = words.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  if (parts.length === 0) return { text: '', found: 0 }
  const wanted = new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('[^\\p{L}\\p{N}]{1,4}')}${parts.at(-1)!.length < 4 ? '(?![\\p{L}\\p{N}])' : ''}`, 'giu')
  const at = [...text.matchAll(wanted)].map((m) => m.index!)
  const shown: Array<{ from: number; to: number }> = []
  for (const i of at) {
    const last = shown.at(-1)
    const [from, to] = [Math.max(0, i - BEFORE), Math.min(text.length, i + AFTER)]
    if (last && i < last.to && to - last.from > LONGEST_PLACE) continue
    if (last && from <= last.to && to - last.from <= LONGEST_PLACE) last.to = to
    else if (shown.length < MOST_PLACES) shown.push({ from, to })
    else break
  }
  return { text: shown.map((s) => `[from ${s.from}]\n${text.slice(s.from, s.to).trim()}`).join('\n\n'), found: at.length }
}
