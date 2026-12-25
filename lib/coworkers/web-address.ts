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
  return [...new Set([...addresses, ...both, ...both.flatMap(twins)])]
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

function cut(s: string, at: string): [string, string | null] {
  const i = s.indexOf(at)
  return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)]
}
