/**
 * A new email names a day and a time at which the person is taken already: one line with both quotes. Read and compared by
 * code alone. It says too little rather than too much: a day that can be understood in two ways, a last day for something,
 * a meeting that is called off, or the very meeting that stands in the calendar already make no line.
 */
import { isCommonWord } from './common-words'
import { whenSaid } from './day-words'
import type { Sortable } from './mail-sort'
import { atIn, dayInWords, inZone, plusDays } from './zones'

export interface Booked { title: string; from: number; to: number; /** Addresses of those invited. */ guests: string[] }
export interface Named { /** The sentence, word for word. */ quote: string; date: string; at: number }

const L = '(?<![\\p{L}\\p{M}\\p{N}])'
const R = '(?![\\p{L}\\p{M}\\p{N}])'
const word = (alternatives: string): RegExp => new RegExp(`${L}(?:${alternatives})${R}`, 'iu')
/** A number is only a time when something says so. "Tuesday, 11 drawings" is none. */
const CLOCK = /(?<!\d)\d{1,2}[:.]\d\d(?!\d)|(?<!\d)\d{1,2} ?(?:am|pm|a\.m|p\.m|o'?clock|baje|बजे)(?!\p{L})|(?<!\p{L})(?:at|@) ?\d{1,2}(?![\d%])|(?<!\p{L})(?:noon|midday)(?!\p{L})/iu
const DAY_AND_HOUR = /(?<!\p{L})(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,? \d{1,2} ?(?:[?.,!)]|$)/iu
/** The last day for something is no meeting. */
const LAST = word('by|before|until|till|latest|deadline|due|closes?|closing|last date|valid|expires?|tak|तक|se pehle|से पहले|antim|अंतिम')
const OFF = word("cancell?ed|called off|postponed|not possible|cannot|can not|can.?t|won.?t|not|unable|nahi|nahin|mat|radd|नहीं|मत|रद्द")
/** Over already, or a report of it. */
const PAST = word('was|were|had|met|attended|yesterday|last (?:week|mon|tue|wed|thu|fri|sat|sun)\\p{L}*|tha|thi|hua|हुआ|था|थी')
const MOST_SENTENCES = 200
/** How long a meeting is taken to last when only its beginning is named. */
const HALF_HOUR = 30 * 60_000
/** Nobody needs to hear today what clashes next year. */
const AHEAD = 60 * 86_400_000

const sentences = (text: string): string[] =>
  text.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').split(/(?<=[.!?।])\s+|\n+/u).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 5 && s.length <= 400).slice(0, MOST_SENTENCES)

/** Days with a time that an email names for something to come. Days are counted from when it was written. */
export function timesNamed(m: Pick<Sortable, 'subject' | 'text' | 'at'>, now: number, zone: string): Named[] {
  const out: Named[] = []
  for (const s of [m.subject, ...sentences(m.text)]) {
    if (!(CLOCK.test(s) || DAY_AND_HOUR.test(s)) || LAST.test(s) || OFF.test(s) || PAST.test(s)) continue
    const w = whenSaid(s.replace(/[.,!?।]+$/u, ''), m.at.getTime(), zone)
    if (!w.ok || !w.sure || w.time === null) continue
    const at = atIn(w.date, w.time, zone)
    if (at <= now || at > now + AHEAD || out.some((x) => x.at === at)) continue
    out.push({ quote: s, date: w.date, at })
  }
  return out
}

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{M}\p{N}-]{3,}/gu) ?? []
/** The meeting itself, booked already: it begins then, and it has the sender, their name or a rare word of the email in it. */
function isIt(e: Booked, n: Named, m: Sortable): boolean {
  if (e.from !== n.at) return false
  if (m.from && e.guests.includes(m.from.address.toLowerCase())) return true
  const said = new Set([...wordsOf(`${m.subject} ${n.quote}`).filter((w) => !isCommonWord(w)), ...wordsOf(m.from?.name ?? '')])
  return wordsOf(e.title).some((w) => said.has(w)) || e.title.trim().toLowerCase() === m.subject.trim().toLowerCase()
}
const cut = (s: string, most: number): string => (s.length > most ? `${s.slice(0, most - 1)}…` : s)

/** One line for each email at most. */
export function clashLines(found: ReadonlyArray<{ mail: Sortable; times: Named[] }>, events: readonly Booked[], zone: string): string[] {
  return found.flatMap(({ mail, times }) => {
    for (const n of times) {
      const there = events.filter((e) => e.from < n.at + HALF_HOUR && n.at < e.to)
      if (there.length === 0 || there.some((e) => isIt(e, n, mail))) continue
      const e = there[0]!
      const who = cut(mail.from?.name || mail.from?.address || 'Somebody', 60)
      return [`${who} writes "${cut(n.quote, 160)}", but you have "${cut(e.title || 'an event', 90)}" then: ${dayInWords(n.date)}, ${inZone(e.from, zone).time} to ${inZone(e.to, zone).time}.`]
    }
    return []
  })
}

/** The days to look at in the calendar, soonest first. */
export const daysOf = (found: ReadonlyArray<{ times: Named[] }>, zone: string): Array<{ from: string; to: string }> =>
  [...new Set(found.flatMap((f) => f.times.map((t) => t.date)))].sort().map((d) => ({ from: new Date(atIn(d, '00:00', zone)).toISOString(), to: new Date(atIn(plusDays(d, 1), '00:00', zone)).toISOString() }))
