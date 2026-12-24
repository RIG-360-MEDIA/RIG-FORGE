/** What a site allows programs to read (robots.txt, RFC 9309). Asked before a page is watched by itself, day after day. */
const OURS = 'rig-forge-coworker'
export const MOST_RULES = 200_000

export interface SiteRules { rules: Array<{ allow: boolean; path: string }>; /** Seconds between two requests, when the site names them. */ delay: number }

/** `name`: the program the rules are read for. */
export function readRules(text: string, name: string = OURS): SiteRules {
  const groups: Array<{ names: string[]; rules: SiteRules['rules']; delay: number }> = []
  let open = false // several names in a row share one group
  for (const raw of text.slice(0, MOST_RULES).split(/\r\n|\r|\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*$/, ''))
    if (!m) continue
    const [key, value] = [m[1]!.toLowerCase(), m[2]!.trim()]
    if (key === 'user-agent') {
      if (!open) groups.push({ names: [], rules: [], delay: 0 })
      groups.at(-1)!.names.push(value.toLowerCase())
      open = true
      continue
    }
    const g = groups.at(-1)
    if (!g) continue
    if (key === 'allow' || key === 'disallow') { open = false; if (value !== '') g.rules.push({ allow: key === 'allow', path: value }) }
    if (key === 'crawl-delay') { open = false; const n = Number(value); if (Number.isFinite(n) && n > 0) g.delay = Math.max(g.delay, n) }
  }
  const mine = groups.filter((g) => g.names.some((n) => n !== '*' && n !== '' && name.startsWith(n)))
  const use = mine.length > 0 ? mine : groups.filter((g) => g.names.includes('*'))
  return { rules: use.flatMap((g) => g.rules), delay: Math.max(0, ...use.map((g) => g.delay)) }
}

/** "*" stands for anything, "$" for the end. Looked through piece by piece, so no pattern can make this slow. */
function fits(pattern: string, path: string): boolean {
  const end = pattern.endsWith('$')
  const parts = (end ? pattern.slice(0, -1) : pattern).split('*')
  if (!path.startsWith(parts[0]!)) return false
  let at = parts[0]!.length
  for (const [i, p] of parts.slice(1).entries()) {
    const last = i === parts.length - 2
    const found = end && last ? (path.length - p.length >= at && path.endsWith(p) ? path.length - p.length : -1) : path.indexOf(p, at)
    if (found < 0) return false
    at = found + p.length
  }
  return !end || at === path.length
}
const plain = (p: string): string => { try { return decodeURI(p) } catch { return p } }

/** The longest rule that fits wins; between equals, "allow". */
export function mayRead(r: SiteRules, address: string): boolean {
  const u = new URL(address)
  const path = plain(`${u.pathname}${u.search}`)
  if (u.pathname === '/robots.txt') return true
  const best = r.rules.filter((x) => fits(plain(x.path), path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0]
  return best?.allow ?? true
}
