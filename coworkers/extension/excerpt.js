/**
 * A page that is too long for one look: its start, its end (totals, dates and "apply here" stand there), and the headings of
 * what lies between, each with the place to read on from. Pure words; nothing here touches a page.
 */
const MOST_HEADINGS = 40
const NAMED = /^(?:section|chapter|part|annex(?:ure)?|appendix|schedule|clause|form|corrigendum|खंड|भाग|अध्याय|अनुबंध|परिशिष्ट|अनुसूची)[ .:-]*[\p{L}\d]/iu
const NUMBERED = /^\d{1,2}(?:\.\d{1,2}){0,3}[.)]?\s+\p{L}[^|=\[\]]{2,80}$/u

/** 1 stands highest. 0: not a heading. */
function levelOf(line) {
  const h = /^(#{1,6}) \S/.exec(line)
  if (h) return h[1].length
  if (/^--- part of the page from .+ ---$/.test(line)) return 1
  if (line.length <= 120 && NAMED.test(line)) return 3
  if (/^Table \d+ \(\d+ lines\):$/.test(line)) return 4
  return NUMBERED.test(line) && !/[.;,:]$/.test(line) ? 5 : 0
}

/** The headings from one place to another. When there are too many the higher ones stay. */
export function headingsIn(text, from, to, room) {
  const all = []
  for (let at = from; at < to;) {
    const nl = text.indexOf('\n', at), end = nl < 0 || nl > to ? to : nl
    const line = text.slice(at, end).trim(), level = levelOf(line)
    if (level > 0) all.push({ from: at, level, title: line.replace(/^#{1,6} /, '').slice(0, 120) })
    at = end + 1
  }
  let left = room
  const kept = [...all].sort((a, b) => a.level - b.level || a.from - b.from).filter((h, i) => i < MOST_HEADINGS && (left -= h.title.length + 16) >= 0)
  return { headings: kept.sort((a, b) => a.from - b.from).map((h) => ({ from: h.from, title: h.title })), more: all.length - kept.length }
}

/** What stands on the page now and did not before, for as far as it comes from these sites. A frame of another site is not the page's own voice. */
export function newLines(before, now, hosts, most) {
  const plain = (l) => l.replace(/\[\d+( button)?\]/g, '[]').replace(/\s+/g, ' ').trim()
  const had = new Set(before.split('\n').map(plain))
  const out = []
  let ours = true, size = 0
  for (const line of now.split('\n')) {
    const part = /^--- part of the page from (.+) ---$/.exec(line)
    if (part) { ours = part[1] === 'this site' || hosts.includes(part[1]); continue }
    if (!ours || line.trim() === '' || had.has(plain(line))) continue
    if ((size += line.length + 1) > most) break
    out.push(line)
  }
  return out.join('\n')
}

/** One part of the text. From the start of a long page also its end and the headings between. */
export function partOf(text, from, most) {
  if (text.length <= from + most) return { text: text.slice(from), next: null }
  const lineEnd = (start, room) => { const cut = text.lastIndexOf('\n', start + room); return cut > start + room / 2 ? cut + 1 : start + room }
  if (from > 0) { const end = lineEnd(from, most); return { text: text.slice(from, end), next: end } }
  const next = lineEnd(0, Math.floor(most * 0.65))
  const wish = text.length - Math.floor(most * 0.2)
  // It begins with a whole line or word: half a number would be another number.
  const start = /^[^\n]{0,300}\n|^\S*\s/.exec(text.slice(wish))
  const tail = Math.max(next, wish + (start ? start[0].length : 0))
  return { text: text.slice(0, next), next, end: { from: tail, text: text.slice(tail) }, ...headingsIn(text, next, tail, Math.floor(most * 0.1)) }
}
