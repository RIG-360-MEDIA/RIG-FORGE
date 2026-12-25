/**
 * "Tomorrow", "next Monday 11", "kal shaam 5 baje", "अगले सोमवार" into one day and time in the person's own zone. A small
 * model counts days badly, so code does it. Where people mean two different days by the same words, it says so (`sure`
 * false) and names the other day too: the coworker then asks instead of guessing.
 */
import { atIn, dayInWords, inZone, isoIn, plusDays, weekdayOf } from './zones'

export type WhenSaid =
  | { ok: true; date: string; /** null: no time was named. */ time: string | null; sure: boolean; /** The other day these words may mean. */ other: string | null; notes: string[] }
  | { ok: false; why: 'no-day-found' | 'which-day' | 'two-days' | 'no-such-day' }

const L = '(?<![\\p{L}\\p{M}\\p{N}])'
const R = '(?![\\p{L}\\p{M}\\p{N}])'
const word = (alternatives: string): RegExp => new RegExp(`${L}(?:${alternatives})${R}`, 'u')

const DAYS: readonly RegExp[] = [
  'mon|monday|somvaa?r|somwaa?r|सोमवार|सोम', 'tue|tues|tuesday|mangal(?:vaa?r|waa?r)?|मंगलवार|मंगल', 'wed|weds|wednesday|budh(?:vaa?r|waa?r)?|बुधवार|बुध', 'thu|thur|thurs|thursday|guru(?:vaa?r|waa?r)|brihaspati(?:vaa?r|waa?r)|veervaa?r|गुरुवार|गुरूवार|बृहस्पतिवार|वीरवार',
  'fri|friday|shukra?(?:vaa?r|waa?r)|शुक्रवार', 'sat|saturday|shani(?:vaa?r|waa?r)|शनिवार', 'sun|sunday|ravi(?:vaa?r|waa?r)|itvaa?r|itwaa?r|रविवार|इतवार',
].map(word)
const MONTHS = [
  'jan|january|janvari|janwari|जनवरी', 'feb|february|farvari|farwari|फरवरी|फ़रवरी', 'mar|march|मार्च', 'apr|april|aprail|अप्रैल', 'may|mai|मई', 'jun|june|जून', 'jul|july|julai|जुलाई', 'aug|august|agast|अगस्त',
  'sep|sept|september|sitambar|सितंबर|सितम्बर', 'oct|october|aktubar|अक्टूबर|अक्तूबर', 'nov|november|navambar|नवंबर|नवम्बर', 'dec|december|disambar|दिसंबर|दिसम्बर',
]
const MONTH = MONTHS.join('|')
const NEXT = 'next|agle|agla|agli|अगले|अगला|अगली'
const THIS = 'this|is|इस'
const COMING = 'coming|upcoming|aane ?wale|aanewale|आने वाले|आनेवाले'
const NUMBERS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, ek: 1, एक: 1, two: 2, do: 2, दो: 2, three: 3, teen: 3, तीन: 3, four: 4, char: 4, chaar: 4, चार: 4, five: 5, paanch: 5, panch: 5, पांच: 5, पाँच: 5, six: 6, chhah: 6, chhe: 6, छह: 6, seven: 7, saat: 7, सात: 7, ten: 10, das: 10, दस: 10 }
const N = `\\d{1,3}|${Object.keys(NUMBERS).join('|')}`
const count = (s: string): number => NUMBERS[s] ?? Number(s)

const plain = (s: string): string => s.normalize('NFC').toLowerCase().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[,;!?()"“”‘’।]+/g, ' ').replace(/(\d)\s*(st|nd|rd|th)(?![\p{L}])/gu, '$1').replace(/\ba\.m\.?/g, 'am').replace(/\bp\.m\.?/g, 'pm').replace(/\s+/g, ' ').trim()

interface Taken { text: string; m: RegExpExecArray | null }
/** Finds it and takes it out, so that a number is not read twice. */
function take(text: string, r: RegExp): Taken {
  const m = r.exec(text)
  return m ? { text: `${text.slice(0, m.index)} · ${text.slice(m.index + m[0].length)}`, m } : { text, m: null }
}
const exists = (y: number, m: number, d: number): string | null => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null }
const two = (n: number): string => String(n).padStart(2, '0')

interface Day { date: string; other: string | null; notes: string[] }
const surely = (date: string): Day => ({ date, other: null, notes: [] })

/** A day of a month without a year: the next one. One that has just passed may be meant as well. */
function ofMonth(today: string, m: number, d: number): Day | null {
  const y = Number(today.slice(0, 4))
  const here = exists(y, m, d)
  const later = exists(y + 1, m, d) ?? exists(y + 2, m, d) ?? exists(y + 3, m, d) ?? exists(y + 4, m, d)
  if (here && here >= today) return surely(here)
  if (!later) return null
  return here && plusDays(here, 60) >= today ? { date: later, other: here, notes: [`${dayInWords(here)} has passed`] } : surely(later)
}
function ofWeek(today: string, weekday: number, how: 'bare' | 'this' | 'next' | 'coming' | 'next-week'): Day {
  const now = weekdayOf(today)
  const near = plusDays(today, (weekday - now + 7) % 7 || 7)
  const thisWeek = plusDays(today, weekday - now)
  const nextWeek = plusDays(thisWeek, 7)
  if (how === 'next-week') return surely(nextWeek)
  if (how === 'coming') return surely(near)
  if (how === 'this') return thisWeek >= today ? surely(thisWeek) : { date: near, other: null, notes: ['that day of this week has passed'] }
  if (how === 'bare') return weekday === now ? { date: near, other: today, notes: ['today is that day too'] } : surely(near)
  // "Next Friday" on a Monday: some mean this week's Friday, some the one after.
  if (nextWeek !== near) return { date: nextWeek, other: near, notes: ['"next" is understood in two ways'] }
  return nextWeek === plusDays(today, 1) ? { date: nextWeek, other: plusDays(nextWeek, 7), notes: ['"next" is understood in two ways'] } : surely(nextWeek)
}

type Found = { day: Day | null; text: string } | { bad: 'which-day' | 'two-days' | 'no-such-day' }
function findDay(all: string, today: string): Found {
  const y = Number(today.slice(0, 4))
  const days: Day[] = []
  let text = all
  const bad = (d: string | Day | null): boolean => { if (d === null) return true; days.push(typeof d === 'string' ? surely(d) : d); return false }
  const next = (r: RegExp): RegExpExecArray | null => { const t = take(text, r); text = t.text; return t.m }

  let m = next(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/)
  if (m && bad(exists(Number(m[1]), Number(m[2]), Number(m[3])))) return { bad: 'no-such-day' }
  // Day first, as people write it here. "1/15" can only be the other way round.
  m = next(/(?<![\d:])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/) ?? next(/(?<![\d:])(\d{1,2})(\/)(\d{1,2})(?!\d)/)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[3])]
    const [d, mon] = b > 12 && a <= 12 ? [b, a] : [a, b]
    if (bad(m[4] ? exists(Number(m[4]) + (m[4].length === 2 ? 2000 : 0), mon, d) : ofMonth(today, mon, d))) return { bad: 'no-such-day' }
  }
  m = next(new RegExp(`${L}(\\d{1,2})(?: of)? ?(${MONTH})(?:${R}|(?=\\d))(?: ?'?(\\d{4})(?!\\d|:))?`, 'u'))
  const back = m ? null : next(new RegExp(`${L}(${MONTH}) (\\d{1,2})(?![\\d:.]|\\s*(?:am|pm|baje|बजे))(?: (\\d{4})(?!\\d|:))?`, 'u'))
  if (m || back) {
    const [d, name, year] = m ? [m[1]!, m[2]!, m[3]] : [back![2]!, back![1]!, back![3]]
    const mon = MONTHS.findIndex((x) => x.split('|').includes(name)) + 1
    if (bad(year ? exists(Number(year), mon, Number(d)) : ofMonth(today, mon, Number(d)))) return { bad: 'no-such-day' }
  }
  m = next(new RegExp(`${L}(?:(\\d{1,2}) (?:tareekh|tarikh|taareekh|तारीख|तारीख़)|(?:on )?the (\\d{1,2}))${R}(?! (?:am|pm|baje))`, 'u'))
  if (m) {
    const d = Number(m[1] ?? m[2])
    const at = [0, 1, 2].map((n) => { const month = Number(today.slice(5, 7)) - 1 + n; return exists(y + Math.floor(month / 12), (month % 12) + 1, d) }).find((x) => x !== null && x >= today)
    if (bad(at ?? null)) return { bad: 'no-such-day' }
  }
  if (next(word('end of (?:the |this )?month|month ?end|mahine ke (?:ant|aakhir|akhir)(?: tak| mein)?|महीने के (?:अंत|आखिर)(?: तक| में)?'))) days.push(surely(new Date(Date.UTC(y, Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10)))
  m = next(new RegExp(`${L}(?:in |after )?(${N}) (days?|weeks?|din|hafte|hafton|दिन|हफ्ते|हफ़्ते|सप्ताह)(?: (?:from now|from today|later|baad|ke baad|mein|me|बाद|के बाद|में))?${R}`, 'u'))
  if (m) days.push(surely(plusDays(today, count(m[1]!) * (/^(?:w|haf|हफ|सप)/u.test(m[2]!) ? 7 : 1))))
  if (next(word('day after tomorrow|overmorrow|parson?|परसों'))) days.push(surely(plusDays(today, 2)))
  // The same Hindi word means yesterday when the sentence is about the past.
  const past = word('tha|the|thi|hua|hui|gaya|gayi|था|थे|थी|हुआ|हुई|गया|गयी|गई').test(text)
  if (next(word('kal|कल'))) days.push(surely(plusDays(today, past ? -1 : 1)))
  if (next(word('tomorrow|tomorow|tommorow|tmrw|tmr'))) days.push(surely(plusDays(today, 1)))
  if (next(word('yesterday'))) days.push(surely(plusDays(today, -1)))
  if (next(word('today|aaj|आज'))) days.push(surely(today))
  if (!days.length && word('tonight').test(text)) days.push(surely(today))

  const week = next(word(`(?:${NEXT}) (?:week|hafte|हफ्ते|हफ़्ते|सप्ताह)`)) !== null
  const named = DAYS.flatMap((r, i) => (r.test(text) ? [i + 1] : []))
  if (named.length > 1) return { bad: 'two-days' }
  if (named.length === 1) {
    const r = DAYS[named[0]! - 1]!.source
    const how = week ? 'next-week' : new RegExp(`${L}(?:${NEXT}) (?=${r})`, 'u').test(text) ? 'next' : new RegExp(`${L}(?:${COMING}) (?=${r})`, 'u').test(text) ? 'coming' : new RegExp(`${L}(?:${THIS}) (?=${r})`, 'u').test(text) ? 'this' : 'bare'
    next(new RegExp(r, 'u'))
    const day = ofWeek(today, named[0]!, how)
    if (days.length === 0) days.push(day)
    // "Friday 16 January", and the 16th is a Saturday: one of the two is a slip.
    else if (weekdayOf(days[0]!.date) !== named[0]) return { text, day: { date: days[0]!.date, other: day.date, notes: [`${dayInWords(days[0]!.date).replace(/^\S+ /, '')} is a ${dayInWords(days[0]!.date).split(' ')[0]}`] } }
  } else if (days.length === 0 && (week || word(`(?:${NEXT}) (?:month|mahine|महीने)|weekend|this week|is hafte|इस हफ्ते`).test(text))) return { bad: 'which-day' }
  if (new Set(days.map((d) => d.date)).size > 1) return { bad: 'two-days' }
  return { day: days[0] ?? null, text }
}

type Part = 'morning' | 'afternoon' | 'evening' | 'night'
const PARTS: ReadonlyArray<[Part, RegExp]> = [['morning', word('morning|subah|subha|savere|सुबह|सवेरे')], ['afternoon', word('afternoon|dopahar|dopaher|दोपहर')], ['evening', word('evening|shaam|sham|शाम')], ['night', word('night|tonight|raat|रात')]]
interface Clock { time: string; notes: string[]; sure: boolean }
function clock(hour: number, minute: number, ap: string | undefined, part: Part | null, loose: boolean): Clock | null {
  if (hour > 23 || minute > 59 || (ap && (hour < 1 || hour > 12))) return null
  const at = (h: number, notes: string[] = [], sure = true): Clock => ({ time: `${two(h)}:${two(minute)}`, notes, sure })
  if (ap) return at((hour % 12) + (ap === 'pm' ? 12 : 0))
  if (hour === 0 || hour > 12) return at(hour)
  if (part === 'morning') return at(hour === 12 ? 0 : hour, [], hour !== 12)
  if (part === 'afternoon') return hour >= 11 ? at(hour) : at(hour + 12)
  if (part === 'evening') return at(hour === 12 ? 12 : hour + 12, [], hour >= 4 && hour < 12)
  if (part === 'night') return hour >= 7 && hour < 12 ? at(hour + 12) : at(hour % 12, ['after midnight it is already the next day'], false)
  // Two figures for the hour, as in 09:30, is the 24-hour way.
  if (!loose) return at(hour)
  if (hour === 7) return at(7, ['7 may be morning or evening'], false)
  return hour >= 8 ? at(hour) : at(hour + 12, [`${hour} was taken as ${hour} in the afternoon`])
}

function findTime(all: string, now: number, zone: string): { clock: Clock | null; text: string; moment?: number; bad?: true } {
  const part = PARTS.find(([, r]) => r.test(all))?.[0] ?? null
  let t = take(all, new RegExp(`${L}(?:in |after )?(${N}|half an|aadhe|आधे) (hours?|hrs?|minutes?|mins?|ghante|ghanta|घंटे|घण्टे|मिनट)(?: (?:from now|baad|ke baad|mein|me|में|बाद|के बाद))?${R}`, 'u'))
  if (t.m) { const n = /^(?:half|aadhe|आधे)/u.test(t.m[1]!) ? 0.5 : count(t.m[1]!); return { clock: null, text: t.text, moment: now + n * (/^m|मि/u.test(t.m[2]!) ? 60_000 : 3_600_000) } }
  const special: ReadonlyArray<[RegExp, number, number]> = [[word('noon|midday'), 12, 0], [word('midnight|aadhi raat|आधी रात'), 0, 0]]
  for (const [r, h, m] of special) { t = take(all, r); if (t.m) return { clock: { time: `${two(h)}:${two(m)}`, notes: h === 0 ? ['midnight belongs to two days'] : [], sure: h !== 0 }, text: t.text } }
  const made = (h: number, m: number, ap: string | undefined, loose: boolean, text: string) => { const c = clock(h, m, ap, part, loose); return c ? { clock: c, text } : { clock: null, text, bad: true as const } }
  // Half and quarter hours in Hindi: "saadhe paanch" is 5:30, "paune paanch" 4:45.
  t = take(all, new RegExp(`${L}(?:(dedh|डेढ़|डेढ़)|(dhai|dhaai|ढाई))(?: (?:baje|बजे))?${R}`, 'u'))
  if (t.m) return made(t.m[1] ? 1 : 2, 30, undefined, true, t.text)
  t = take(all, new RegExp(`${L}(half past|quarter past|quarter to|saadhe|sadhe|साढ़े|साढ़े|sava|savaa|सवा|paune|पौने) (${N})(?: ?(am|pm)| (?:baje|बजे))?${R}`, 'u'))
  if (t.m) {
    const h = count(t.m[2]!)
    const kind = /^(?:half|sa+dhe|सा)/u.test(t.m[1]!) ? 30 : /^(?:quarter past|sav|सवा)/u.test(t.m[1]!) ? 15 : -15
    return h < 1 || h > 12 ? { clock: null, text: t.text, bad: true } : kind > 0 ? made(h, kind, t.m[3], true, t.text) : made(h === 1 ? 12 : h - 1, 45, t.m[3], true, t.text)
  }
  t = take(all, new RegExp(`${L}(\\d{1,2})[:.](\\d{2}) ?(am|pm|baje|बजे|hrs|h)?${R}`, 'u'))
  if (t.m) return made(Number(t.m[1]), Number(t.m[2]), /^[ap]m$/.test(t.m[3] ?? '') ? t.m[3] : undefined, t.m[1]!.length === 1 || /baje|बजे/u.test(t.m[3] ?? ''), t.text)
  t = take(all, new RegExp(`${L}(${N}) ?(am|pm|o'?clock|baje|बजे)${R}`, 'u'))
  if (t.m) return made(count(t.m[1]!), 0, /^[ap]m$/.test(t.m[2]!) ? t.m[2] : undefined, true, t.text)
  t = take(all, new RegExp(`${L}(?:at |@ ?)(\\d{1,2})${R}`, 'u'))
  if (!t.m) t = take(all, /(?<![\d:.\p{L}])(\d{1,2})(?![\d:.\p{L}])/u)
  return t.m ? made(Number(t.m[1]), 0, undefined, true, t.text) : { clock: null, text: all }
}

/** `now`: when the words were written, not when they are read. */
export function whenSaid(words: string, now: number, zone: string): WhenSaid {
  const today = inZone(now, zone).date
  const text = plain(words)
  const found = findDay(text, today)
  if ('bad' in found) return { ok: false, why: found.bad }
  const t = findTime(found.text, now, zone)
  if (t.moment !== undefined && !found.day) { const l = inZone(t.moment, zone); return { ok: true, date: l.date, time: l.time, sure: true, other: null, notes: [] } }
  // "Friday 15" is a day of the month when no clock shows 15 like that, and that Friday is the 15th.
  const bare = /(?<![\d:.\p{L}])(\d{1,2})(?![\d:.\p{L}])/u.exec(found.text)
  const weekdayOnly = found.day && DAYS.some((r) => r.test(text)) && bare && !word('am|pm|baje|बजे').test(found.text) && !new RegExp(`(?:at |@ ?)${bare[1]}`).test(found.text)
  if (weekdayOnly) {
    const hits = [0, 7, 14, 21, 28].map((n) => plusDays(found.day!.date, n)).filter((d) => Number(d.slice(8)) === Number(bare[1]))
    if (Number(bare[1]) > 12) return hits[0] ? { ok: true, date: hits[0], time: null, sure: true, other: null, notes: [] } : { ok: false, why: 'no-such-day' }
    if (hits.includes(found.day!.date) && t.clock) return { ok: true, date: found.day!.date, time: t.clock.time, sure: false, other: found.day!.other, notes: [...found.day!.notes, `${bare[1]} may be the time or the day of the month`] }
  }
  if (t.bad) return { ok: false, why: 'no-such-day' }
  if (!found.day) {
    if (!t.clock) return { ok: false, why: 'no-day-found' }
    // Only a time: the next one that comes.
    const at = atIn(today, t.clock.time, zone)
    const date = at > now ? today : plusDays(today, 1)
    return { ok: true, date, time: t.clock.time, sure: false, other: at > now ? plusDays(today, 1) : null, notes: [...t.clock.notes, 'no day was named'] }
  }
  const late = t.clock !== null && found.day.date === today && atIn(today, t.clock.time, zone) <= now
  return {
    ok: true, date: found.day.date, time: t.clock?.time ?? null, other: found.day.other, sure: found.day.other === null && found.day.notes.length === 0 && (t.clock?.sure ?? true) && !late && found.day.date >= today,
    notes: [...found.day.notes, ...(t.clock?.notes ?? []), ...(late || found.day.date < today ? ['that has already passed'] : [])],
  }
}

/** As the coworker and the card show it. */
export const whenInWords = (w: { date: string; time: string | null }): string => `${dayInWords(w.date)}${w.time ? `, ${w.time}` : ''}`
export const whenIso = (w: { date: string; time: string }, zone: string): string => isoIn(atIn(w.date, w.time, zone), zone)
