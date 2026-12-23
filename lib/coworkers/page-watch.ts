/**
 * Has a watched page really changed (T05)? The print is of the cleaned text: clocks, visitor numbers and "last updated"
 * are taken out. What differs between two looks a few seconds apart is an advert or a counter, never news.
 * Plain code on stored copies: no model, no clock of its own.
 */
import type { Opened } from './open-page'
import { valuesIn } from './values'

export interface Copy { lines: string[]; links: Array<{ text: string; address: string }>; host: string }
/** What is kept of a page between two looks. */
export interface PageState {
  /** Each line, and in how many looks running it stood there. */
  lines: Array<[string, number]>
  links: string[]
  /** How often a line came (back). One that comes and goes all the time is no news. */
  came: Record<string, number>
  /** Lines that change at every visit, with their figures taken out. */
  noise: string[]
}
export interface PageNews { added: string[]; gone: string[]; links: Array<{ text: string; address: string }> }

const [MOST_LINES, LINE, MOST_LINKS, MOST_CAME, MOST_NOISE] = [3000, 300, 300, 3000, 300]
const [SHOWN_ADDED, SHOWN_GONE, SHOWN_LINKS] = [40, 20, 20]
/** Come and gone this often, it is a rotating line. */
const FLIPS = 3

const CLOCK = /(?<!\d)\d{1,2}:\d{2}:\d{2}(?:\s?[ap]\.?m\.?)?(?!\d)/gi
const COUNTS = /visitors?(?: (?:count(?:er)?|number|no\.?|today|online|so far)\s*[:#=-]?|\s*[:#=])\s*\d|\d[\d,]* (?:visitors|visits|page views|views|hits)\b|(?:^|\W)(?:visits|hits|views|page views|total hits)\s*[:=]\s*\d|\busers? online|online users?|^(?:page |site |website |this (?:page|site) (?:was |is )?)?(?:last )?(?:updated|modified|refreshed|reviewed)\b|last (?:updated|modified|refreshed|reviewed)|page (?:generated|loaded|rendered)|server time|current (?:date|time)|today(?:'s)? (?:is|date)|copyright|©|all rights reserved|आगंतुक|विज़िटर|विजिटर|अंतिम (?:अद्यतन|अपडेट|संशोधन)|आज की (?:तिथि|तारीख)/i
const DATE_WORDS = /(?:mon|tues|wednes|thurs|fri|satur|sun)day|\b(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec|am|pm|ist|hrs?|st|nd|rd|th)\b|january|february|march|april|june|july|august|september|october|november|december|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|[\d\s.,:/|()-]/gi

/** Empty when the line only counts visitors, shows a clock or names today. `today` is "2026-12-23". */
export function cleanLine(raw: string, today: string): string {
  const l = raw.replace(/ ?\[\d+\]/g, '').replace(CLOCK, '').replace(/\s+/g, ' ').trim().slice(0, LINE)
  if (l === '' || !/[\p{L}\p{N}]/u.test(l) || COUNTS.test(l)) return ''
  const now = valuesIn(l).dates.includes(today)
  if (now && l.replace(DATE_WORDS, '') === '') return ''
  return now && /\b(?:as on|as of|today)\b/i.test(l) ? l.replace(/\d+/g, '#') : l
}
/** A session number in an address changes at every visit. */
const plainLink = (a: string): string => a.replace(/;jsessionid=[^?#]*/i, '').replace(/([?&])(?:phpsessid|sid|sessionid|jsessionid|_|ts|rand)=[^&]*&?/gi, '$1').replace(/[?&]$/, '')

export function copyOf(p: Opened, today: string): Copy {
  const host = new URL(p.address).hostname
  return {
    host, lines: p.text.replace(/\0/g, '').split('\n').map((l) => cleanLine(l, today)).filter((l) => l !== '').slice(0, MOST_LINES),
    // Links to other sites are mostly adverts. One that matters stands in a line of the page too.
    links: [...new Map(p.links.filter((l) => new URL(l.address).hostname === host).map((l) => [plainLink(l.address), { text: l.text.slice(0, 200), address: plainLink(l.address) }])).values()].slice(0, MOST_LINKS),
  }
}

const key = (l: string): string => l.toLowerCase()
const shape = (l: string): string => key(l).replace(/[\d०-९]+/g, '#')
/** Lines of `a` that `b` does not hold, counting repeats. Moved lines are no news. */
function only(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>()
  for (const l of b) left.set(key(l), (left.get(key(l)) ?? 0) + 1)
  return a.filter((l) => { const n = left.get(key(l)) ?? 0; if (n > 0) left.set(key(l), n - 1); return n === 0 })
}

/** The state after this look. `noise`: lines that were seen to change by themselves. */
export function after(s: PageState | null, c: Copy, noise: readonly string[] = []): PageState {
  const looks = new Map((s?.lines ?? []).map(([l, n]) => [key(l), n]))
  const came = { ...(s?.came ?? {}) }
  for (const l of s ? only(c.lines, s.lines.map(([x]) => x)) : []) came[key(l)] = (came[key(l)] ?? 0) + 1
  return {
    lines: c.lines.map((l) => [l, (looks.get(key(l)) ?? 0) + 1]), links: c.links.map((l) => l.address),
    came: Object.fromEntries(Object.entries(came).slice(-MOST_CAME)), noise: [...new Set([...(s?.noise ?? []), ...noise])].slice(-MOST_NOISE),
  }
}

/** Lines that differ between two looks at the same moment. */
export const noiseBetween = (a: Copy, b: Copy): string[] => [...new Set([...only(a.lines, b.lines), ...only(b.lines, a.lines)].map(shape))]

/** What is new, or null. `words`: only what holds one of these counts. */
export function newsIn(s: PageState, c: Copy, words: readonly string[] = [], noise: readonly string[] = []): PageNews | null {
  const quietShapes = new Set([...s.noise, ...noise])
  const quiet = (l: string): boolean => quietShapes.has(shape(l)) || (s.came[key(l)] ?? 0) >= FLIPS
  const old = s.lines.map(([l]) => l)
  const added = only(c.lines, old).filter((l) => !quiet(l))
  const looks = new Map(s.lines.map(([l, n]) => [key(l), n]))
  // A line seen only once and gone again was an advert, unless something came in its place.
  const gone = only(old, c.lines).filter((l) => !quiet(l) && (added.length > 0 || (looks.get(key(l)) ?? 0) >= 2))
  const known = new Set(s.links)
  const links = c.links.filter((l) => !known.has(l.address) && !quiet(l.text))
  const about = (t: string): boolean => words.length === 0 || words.some((w) => key(t).includes(key(w)))
  if (![...added, ...gone, ...links.map((l) => l.text)].some(about)) return null
  return { added: added.slice(0, SHOWN_ADDED), gone: gone.slice(0, SHOWN_GONE), links: links.slice(0, SHOWN_LINKS) }
}

/** A page that is suddenly nearly empty, or quite another one, has mostly not loaded. Not news before it stays so. */
export function farOff(s: PageState, c: Copy): 'far-shorter' | 'another-page' | null {
  const size = (l: readonly string[]): number => l.reduce((n, x) => n + x.length, 0)
  const old = s.lines.map(([l]) => l)
  if (size(old) > 200 && size(c.lines) < size(old) * 0.3) return 'far-shorter'
  return old.length >= 5 && old.length - only(old, c.lines).length < old.length * 0.1 ? 'another-page' : null
}

const cut = (s: string, most: number): string => (s.length <= most ? s : `${s.slice(0, most - 1).trimEnd()}…`)
/** One line for the bell. */
export function newsLine(n: PageNews): string {
  if (n.added.length === 1 && n.gone.length === 1) return `It said "${cut(n.gone[0]!, 90)}". Now it says "${cut(n.added[0]!, 90)}".`
  const [what, all] = n.added.length > 0 ? ['New', n.added] : n.links.length > 0 ? ['New link', n.links.map((l) => l.text)] : ['No longer there', n.gone]
  return `${what}: "${cut(all[0]!, 140)}"${all.length > 1 ? ` and ${all.length - 1} more` : ''}.`
}
