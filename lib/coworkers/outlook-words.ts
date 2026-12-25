/**
 * The search words coworkers know from Gmail, said the way Outlook understands them (KQL):
 * learn.microsoft.com/graph/search-query-parameter. What Outlook cannot search is looked at afterwards, or refused by name:
 * never left out silently, or a coworker would believe it had searched for it.
 */
import { NotDoneError } from './tools'

export type Folder = 'inbox' | 'sentitems' | 'drafts' | 'archive'
export interface OutlookSearch {
  /** null: nothing to search for, so the newest are listed. */
  kql: string | null
  folder: Folder | null
  /** Marks that are looked at on each email that was found. */
  has: string[]
  hasNot: string[]
}
const FOLDERS: Readonly<Record<string, Folder>> = { inbox: 'inbox', sent: 'sentitems', draft: 'drafts', drafts: 'drafts', archive: 'archive' }
const PEOPLE: Readonly<Record<string, string>> = { from: 'from', to: 'to', cc: 'cc', bcc: 'bcc', subject: 'subject', filename: 'attachment' }
const no = (what: string): never => { throw new NotDoneError(`outlook-search-words: ${what.slice(0, 60)}`) }
/** Only letters, numbers and the signs of addresses and names. The rest separates words anyway. */
const plain = (v: string): string => v.replace(/["\\()*]/g, ' ').replace(/\s+/g, ' ').trim()
const quoted = (v: string): string => (/^[\p{L}\p{M}\p{N}@._+-]+$/u.test(v) && !/^(?:and|or|not|near)$/i.test(v) ? v : `"${v}"`)
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const SPAN: Readonly<Record<string, number>> = { h: 1 / 24, d: 1, w: 7, m: 31, y: 366 }

function dateOf(op: string, v: string, now: number): string {
  const sign = op === 'after' || op === 'newer' || op === 'newer_than' ? '>=' : '<'
  const span = /^(\d{1,4})([hdwmy])$/i.exec(v)
  if (/_than$/.test(op)) return span ? `received${sign}${dayOf(now - Number(span[1]) * SPAN[span[2]!.toLowerCase()]! * 86_400_000)}` : no(`${op}:${v}`)
  const day = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(v)
  const ms = day ? Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : /^\d{9,11}$/.test(v) ? Number(v) * 1000 : NaN
  return Number.isFinite(ms) ? `received${sign}${dayOf(ms)}` : no(`${op}:${v}`)
}
const MARK: Readonly<Record<string, readonly [string, boolean]>> = { unread: ['UNREAD', true], read: ['UNREAD', false], starred: ['STARRED', true], important: ['IMPORTANT', true] }

/** Inside brackets and beside an OR only words can stand that Outlook itself searches. The rest is looked at afterwards, on every email. */
export function toOutlook(words: string, now: number): OutlookSearch {
  const out: OutlookSearch = { kql: null, folder: null, has: [], hasNot: [] }
  const tokens = words.match(/-?[a-z_]+:"[^"]*"|-?[a-z_]+:\([^()]*\)|-?"[^"]*"|[()]|[^\s()]+/gi) ?? []
  const kql: string[] = []
  if (/[{}]/.test(words)) no('{ }')
  // An OR inside brackets says nothing about what stands outside them.
  let level = 0
  const either = tokens.some((t) => { if (t === '(') level++; else if (t === ')') level--; return level === 0 && (t === 'OR' || t === '|') })
  let depth = 0
  const put = (s: string): void => { if (kql.length > 0 && !/^(?:OR|\()$|NOT \($/.test(kql.at(-1)!) && s !== ')' && s !== 'OR') kql.push('AND'); kql.push(s) }
  for (const t of tokens) {
    if (t === '(') { depth++; put('('); continue }
    if (t === ')') { if (--depth < 0) no('brackets'); if (kql.at(-1) === '(') no('empty brackets'); put(')'); continue }
    if (t === 'OR' || t === '|') { if (kql.length === 0) no('OR'); put('OR'); continue }
    if (t === 'AND') continue
    if (t === '-') no('-(')
    const not = t.startsWith('-')
    const bare = not ? t.slice(1) : t
    const m = /^([a-z_]+):(.+)$/i.exec(bare)
    const op = m?.[1]!.toLowerCase() ?? ''
    const value = plain(m?.[2] ?? bare)
    if (value === '') continue
    const top = depth === 0 && !either
    if (op === 'in' || op === 'label') {
      if (!top) no(t)
      if (op === 'in' && ['anywhere', 'all'].includes(value.toLowerCase())) continue
      const folder = op === 'in' ? FOLDERS[value.toLowerCase()] : undefined
      if (folder && !not && out.folder === null) { out.folder = folder; continue }
      if (op === 'in') no(t);
      (not ? out.hasNot : out.has).push(`cat:${value.toLowerCase()}`)
      continue
    }
    if (op === 'is') {
      const mark = MARK[value.toLowerCase()]
      if (!mark || !top) no(t);
      (mark![1] !== not ? out.has : out.hasNot).push(mark![0])
      continue
    }
    const said = op === '' ? quoted(value)
      : op === 'has' ? (value.toLowerCase() === 'attachment' ? 'hasAttachments:true' : no(t))
        : ['after', 'before', 'newer', 'older', 'newer_than', 'older_than'].includes(op) ? dateOf(op, value, now)
          // All the words of subject:(slab rates), in any order.
          : PEOPLE[op] ? (m![2]!.startsWith('(') && value.includes(' ') ? `(${value.split(' ').map((x) => `${PEOPLE[op]}:${quoted(x)}`).join(' AND ')})` : `${PEOPLE[op]}:${quoted(value)}`)
            : ['rfc822msgid', 'list', 'deliveredto', 'category', 'size', 'larger', 'smaller'].includes(op) ? no(t) : quoted(plain(bare))
    put(not ? `NOT ${said}` : said)
  }
  if (depth !== 0) no('brackets')
  if (kql.at(-1) === 'OR') no('OR')
  return { ...out, kql: kql.length > 0 ? kql.join(' ').replaceAll('( ', '(').replaceAll(' )', ')') : null }
}
/** The whole of it stands in quotes, and what is inside is escaped. */
export const searchValue = (kql: string): string => `"${kql.replace(/[\\"]/g, '\\$&')}"`
