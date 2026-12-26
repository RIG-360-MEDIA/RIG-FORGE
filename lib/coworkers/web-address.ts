/** Web addresses as search engines give them, and as a coworker writes them again. */

/** Tails that only follow people from place to place. No page needs them. */
const FOLLOWS = /^(?:srsltid|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|yclid|igshid|mc_[ce]id|utm_[a-z_]+)$/i

/** The address without what only follows people. When there is nothing to cut, not one letter changes. */
export function withoutTail(address: string): string {
  if (!URL.canParse(address)) return address
  const [front, hash] = cut(address, '#')
  const [path, query] = cut(front, '?')
  if (query === null) return address
  const parts = query.split('&')
  const stay = parts.filter((p) => !FOLLOWS.test(p.split('=')[0]!))
  if (stay.length === parts.length) return address
  return `${path}${stay.length > 0 ? `?${stay.join('&')}` : ''}${hash === null ? '' : `#${hash}`}`
}

/**
 * Every address, and the same without all that follows the "?" or "#". A coworker tidies an address before it opens it, and
 * a shorter address can carry nothing out that was not in the longer one. A search engine often gives "http://" where the
 * page is opened with "https://", and the same place with or without "www.": those are the same page too. Never the other
 * way, from "https://" to "http://". The addresses as they were given come first: only so many are remembered.
 */
export function andShorter(addresses: readonly string[]): string[] {
  const pages = addresses.filter((a) => /^https?:/i.test(a) && URL.canParse(a))
  const both = [...pages, ...pages.map((a) => a.split(/[?#]/)[0]!)]
  const less = pages.flatMap(fewerDetails)
  return [...new Set([...addresses, ...both, ...both.flatMap(twins), ...less, ...less.flatMap(twins)])]
}

const MOST_DETAILS = 10
/** "?id=7&state=6&back=&new=0" is often written again without its end, or without what is empty. Never with less in between, or another value. */
function fewerDetails(address: string): string[] {
  const [path, query] = cut(address.split('#')[0]!, '?')
  const parts = query?.split('&') ?? []
  if (parts.length < 2 || parts.length > MOST_DETAILS) return []
  const full = parts.filter((p) => /=./.test(p))
  return [full, ...parts.slice(1).map((_, i) => parts.slice(0, parts.length - 1 - i)), ...full.slice(1).map((_, i) => full.slice(0, full.length - 1 - i))].filter((p) => p.length > 0 && p.length < parts.length).map((p) => `${path}?${p.join('&')}`)
}

/** The same page, written another way: safe line, and with or without "www.". Everything after the name of the site stays. */
function twins(address: string): string[] {
  const m = /^(https?):\/\/(www\.)?([^/?#:@]+)(?=[/?#]|$)/i.exec(address)
  if (!m) return []
  const tail = address.slice(m[0].length)
  const ways = [`https://${m[3]}${tail}`, `https://www.${m[3]}${tail}`]
  // An address of numbers has no "www.".
  return /^[\d.]+$/.test(m[3]!) ? ways.slice(0, 1) : ways
}

const letters = (a: string): string => a.toLowerCase().replace(/(?<=\d)[^\p{L}\p{N}]+(?=\d)/gu, '|').replace(/[^\p{L}\p{N}|]/gu, '')
/**
 * A coworker copies an address and gets a dot or a dash wrong: "Act.2022.pdf" for "Act2022.pdf". Such a page does not exist,
 * and asking the person about it helps nobody. When one seen address has the same letters and figures on the same site, that
 * one is meant. "/1.2" and "/12" are never taken for each other, and nothing new leaves: what is opened was seen before.
 */
export function asSeen(address: string, seen: readonly string[]): string {
  if (!URL.canParse(address) || seen.includes(address)) return address
  const host = new URL(address).host
  return seen.findLast((s) => letters(s) === letters(address) && URL.canParse(s) && new URL(s).host === host) ?? address
}

function cut(s: string, at: string): [string, string | null] {
  const i = s.indexOf(at)
  return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)]
}
