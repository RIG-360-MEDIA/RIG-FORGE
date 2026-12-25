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
 * a shorter address can carry nothing out that was not in the longer one.
 */
export function andShorter(addresses: readonly string[]): string[] {
  return [...new Set(addresses.flatMap((a) => (/^https?:/i.test(a) && URL.canParse(a) ? [a, a.split(/[?#]/)[0]!] : [a])))]
}

function cut(s: string, at: string): [string, string | null] {
  const i = s.indexOf(at)
  return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)]
}
