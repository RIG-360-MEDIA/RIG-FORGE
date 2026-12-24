/**
 * Blanks in a way of working: "Write the letter to {client} about {delay}". They are checked when a skill is saved, and a
 * small form fills them when a job starts. The words of one client never stand in the skill itself.
 * A blank may say what belongs in it and what stands there when nobody says otherwise: {last day: date},
 * {tone: formal | friendly = formal}. Code checks what was filled in: a date stays a date.
 */
import { plainText, readDays } from './say-when'

export const MAX_BLANKS = 8
export const MAX_VALUE = 300
export const MAX_CHOICES = 12
const BLANK_KINDS = ['text', 'date', 'number', 'amount'] as const
export type BlankKind = (typeof BLANK_KINDS)[number] | 'choice'
export interface Blank { name: string; kind: BlankKind; choices: string[]; /** Stands there when nobody fills it. */ value: string | null }

const BLANK = /\{([\p{L}\p{N}][\p{L}\p{M}\p{N} _/-]{0,38})(?::([^{}:=\n]{1,600}))?(?:=([^{}\n]{1,300}))?\}/gu
const tidy = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim()
const keyOf = (name: string): string => name.normalize('NFC').replace(/[\s_]+/g, ' ').trim().toLowerCase()

const FIGURE = /^(?:rs\.?|inr|₹|रु\.?)? ?[+-]?\d[\d,. ]*(?:\/-)? ?(?:%|[\p{L}][\p{L}\p{M}. ]{0,24})?$/u
/** Only the days without a year depend on it, and here it counts only that it is a day at all. */
const ANY_DAY = new Date('2027-01-01T06:00:00Z')
const isDay = (v: string): boolean => {
  const found = readDays(v, ANY_DAY).filter((d) => d.days.length === 1)
  return found.some((d) => /\d/.test(d.words)) && new Set(found.map((d) => d.days[0])).size === 1 && plainText(v).length - found.reduce((n, d) => n + d.words.length, 0) <= 3
}

/** What was filled in, or null when it is something else: words in place of a date, a choice that is not there. */
export function fitted(b: Pick<Blank, 'kind' | 'choices'>, given: string): string | null {
  const v = tidy(given).slice(0, MAX_VALUE)
  if (v === '') return null
  if (b.kind === 'choice') return b.choices.find((c) => c.toLowerCase() === v.toLowerCase()) ?? null
  if (b.kind === 'date') return isDay(v) ? v : null
  if (b.kind === 'text') return v
  return FIGURE.test(plainText(v)) && !readDays(v, ANY_DAY).some((d) => /\d/.test(d.words)) ? v : null
}

/** null: it describes something nobody can fill in. */
function readOne(name: string, what: string | undefined, usual: string | undefined): Blank | null {
  const said = what === undefined ? null : tidy(what)
  const choices = said?.includes('|') ? said.split('|').map(tidy) : []
  const kind = choices.length > 0 ? 'choice' : said === null ? 'text' : BLANK_KINDS.find((k) => k === said.toLowerCase())
  if (!kind || choices.length > MAX_CHOICES || choices.some((c) => c === '' || c.length > 80) || new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return null
  const blank: Blank = { name: keyOf(name), kind, choices, value: null }
  if (usual === undefined) return blank
  const value = fitted(blank, usual)
  return value === null ? null : { ...blank, value }
}

const plain = (b: Blank): boolean => b.kind === 'text' && b.value === null
const same = (a: Blank, b: Blank): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Each blank once, in the order of the text. It is enough to describe it in one place. */
export function blanksOf(text: string): Blank[] {
  const all = new Map<string, Blank>()
  for (const m of text.matchAll(BLANK)) {
    const b = readOne(m[1]!, m[2], m[3]) ?? { name: keyOf(m[1]!), kind: 'text' as const, choices: [], value: null }
    const before = all.get(b.name)
    if (!before || (plain(before) && !plain(b))) all.set(b.name, b)
  }
  return [...all.values()]
}
export const blanksIn = (text: string): string[] => blanksOf(text).map((b) => b.name)

export type BlankFault = 'too-many-blanks' | 'broken-blank'
/** A lone bracket, a bracket in a bracket, a name nobody can fill in, or one blank described in two ways. */
export function blankFault(text: string): BlankFault | null {
  if (/[{}]/.test(text.replace(BLANK, ''))) return 'broken-blank'
  const first = new Map<string, Blank>()
  for (const m of text.matchAll(BLANK)) {
    const b = readOne(m[1]!, m[2], m[3])
    if (!b) return 'broken-blank'
    const before = first.get(b.name)
    if (before && !plain(b) && !same(before, b)) return 'broken-blank'
    if (!plain(b)) first.set(b.name, b)
  }
  return blanksIn(text).length > MAX_BLANKS ? 'too-many-blanks' : null
}

/**
 * `missing`: blanks nobody filled and that have nothing usual. `wrong`: filled with something else than what belongs there.
 * What was filled in is taken word for word, also when it looks like a blank itself.
 */
export function fillBlanks(text: string, values: Readonly<Record<string, string>>): { text: string; missing: string[]; wrong?: string[] } {
  const given = new Map(Object.entries(values).map(([k, v]) => [keyOf(k), tidy(v)] as const).filter(([, v]) => v !== ''))
  const put = new Map<string, string>()
  const [missing, wrong] = [[] as string[], [] as string[]]
  for (const b of blanksOf(text)) {
    const own = given.get(b.name)
    const v = own === undefined ? b.value : fitted(b, own)
    if (v !== null) put.set(b.name, v)
    else (own === undefined ? missing : wrong).push(b.name)
  }
  return { text: text.replace(BLANK, (whole, name: string) => put.get(keyOf(name)) ?? whole), missing, ...(wrong.length > 0 ? { wrong } : {}) }
}
