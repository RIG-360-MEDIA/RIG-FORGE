/**
 * "Every Monday at 9 am look for new tenders on this page": one sentence becomes the filled-in form of a repeating job.
 * Read by code. What the sentence does not say, or says in a way that can mean two things, is marked and never guessed.
 * Nothing is saved here: the person looks at the form and presses Save.
 */
import { indiaDate, nextTime, type TimedRule } from './when'
import { plainText, readDays, readLength, readRepeat, readTime, type Nth } from './say-when'

export type Missing = 'goal' | 'when' | 'days' | 'date' | 'time'
export interface FormDraft {
  goal: string
  /** Only when every part of it was said. */
  rule: TimedRule | null
  every: 'once' | 'day' | 'week' | 'month' | null
  days: number[]; date: number | null; on: string | null; time: string | null; second: boolean
  /** "The second Tuesday" of the month, in place of a date. */
  nth: Nth | null; /** 3: every third month, counted from `from`. */ months: number; from: string | null
  endsOn: string | null; /** So many runs, then it ends. */ times: number | null; doneWhen: string | null; mode: 'prepare' | null
  missing: Missing[]
  /** What it can mean, to choose from. */
  timeChoices: string[]; dayChoices: string[]
  /** "Every hour" is more often than Forge does. */
  tooOften: boolean
}

const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Takes the found words out of the person's own spelling: capitals, Hindi digits and dots may differ. */
function cut(text: string, words: string): string {
  const re = [...words].map((c) => (/\d/.test(c) ? `[${c}${'०१२३४५६७८९'[Number(c)]}]` : c === 'ं' ? '[ंँ]' : c === ' ' ? '\\s+' : c === "'" ? "['‘’]" : escape(c)) + '़?').join('')
  return text.replace(new RegExp(re, 'iu'), ' ')
}
const EDGE = /^(?:[\s,.;:–-]|(?:and|then|at|on|by|ko|pe|par|को|पर|से)(?=\s))+|(?:[\s,;:–-]|\s(?:and|at|on|by|from|every|ko|pe|को|पर|हर|har))+$/giu
const UNTIL = /\b(?:until|till|up ?to)\s+([^,.;]+?)(?=\s*(?:[,;]|\.(?:\s|$)|$|\s(?:and|then)\s))/iu
/** Longest first. */
const FROM = ['starting from', 'starting on', 'beginning on', 'counted from', 'starting', 'beginning', 'from', 'on']
const NO_SEND = /\b(?:do not|don't|dont|never) send\b|\bmat bhej\w*|\bbhej\w* mat\b|भेज\S* मत|मत भेज/iu

/** Counted from the month that was said, or from the next one that comes. */
function monthly(nth: Nth | null, date: number | null, months: number, from: string | null, time: string, now: Date): TimedRule {
  const plain = { every: 'month' as const, ...(nth ? { nth: nth.nth, day: nth.day as 1 | 'working' } : { date: date! }), time }
  return months === 1 ? plain : { ...plain, months, from: from ?? indiaDate(nextTime(plain, now)!.getTime()) }
}

export function readForm(sentence: string, now: Date): FormDraft {
  const text = sentence.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 4000)
  let rest = text
  let [endsOn, doneWhen] = [null as string | null, null as string | null]
  const until = UNTIL.exec(rest)
  if (until) {
    const day = readDays(until[1]!, now)
    if (day[0]?.days.length === 1) endsOn = day[0].days[0]!
    else if (day.length === 0 && !readTime(until[0]) && until[1]!.trim().split(' ').length >= 2) doneWhen = until[1]!.trim()
    if (endsOn || doneWhen) rest = rest.replace(until[0], ' ')
  } else {
    // "31 January tak"
    const day = readDays(rest, now).find((d) => new RegExp(`${escape(d.words)}\\s+(?:tak|तक)(?![\\p{L}\\p{M}])`, 'u').test(plainText(rest)))
    if (day?.days.length === 1) { endsOn = day.days[0]!; rest = cut(cut(rest, `${day.words} tak`), `${day.words} तक`) }
  }
  // Only beside something that repeats: "measure it 3 times" alone is the work itself.
  const long = readRepeat(rest) ? readLength(rest) : null
  if (long) {
    rest = cut(rest, long.words)
    if (long.days !== null && !endsOn) endsOn = indiaDate(now.getTime() + (long.days - 1) * 86_400_000)
  }
  const times = long?.times ?? null
  const repeat = readRepeat(rest)
  const used = [...(repeat?.words ?? [])]
  let plain = rest
  for (const w of used) plain = cut(plain, w)
  // "Every year on 1 April", "every 3 months from 5 January": the day says the month it is counted from.
  const start = repeat && repeat.months > 1 ? readDays(plain, now)[0] ?? null : null
  if (start) {
    const lead = FROM.find((w) => plainText(plain).includes(`${w} ${start.words}`))
    plain = cut(plain, `${lead ? `${lead} ` : ''}${start.words}`)
  }
  const once = repeat ? null : readDays(plain, now)[0] ?? null
  if (once) { used.push(once.words); plain = cut(plain, once.words) }
  const time = readTime(plain)
  if (time) plain = cut(plain, time.words)
  const goal = plain.replace(EDGE, '').replace(/[\s,;]+(?=[.!?]\s*$)/u, '').replace(/\s+([,.;])/g, '$1').replace(/\s+/g, ' ').trim()

  const every = repeat && repeat.every !== 'too-often' ? repeat.every : once ? 'once' as const : null
  const on = once?.days.length === 1 ? once.days[0]! : null
  const at = time?.times.length === 1 ? time.times[0]! : null
  const firstDay = start?.days.length === 1 ? start.days[0]! : null
  const nth = repeat?.nth ?? null
  const date = nth ? null : repeat?.date ?? (firstDay ? Number(firstDay.slice(8)) : null)
  const months = repeat?.months ?? 1
  // "Every year on the 5th" does not say in which month.
  const onDay = (nth !== null || date !== null) && (months !== 12 || firstDay !== null)
  const missing: Missing[] = [
    ...(goal.split(' ').filter((w) => /\p{L}[\p{L}\p{M}]/u.test(w)).length < 2 ? ['goal' as const] : []), ...(every === null ? ['when' as const] : []),
    ...(every === 'week' && repeat!.days.length === 0 ? ['days' as const] : []), ...((every === 'month' && !onDay) || (every === 'once' && on === null) ? ['date' as const] : []), ...(at === null ? ['time' as const] : []),
  ]
  const days = repeat?.days ?? []
  const second = repeat?.second === true && every === 'week'
  const ready = !missing.some((m) => m !== 'goal')
  const rule: TimedRule | null = !ready ? null
    : every === 'once' ? { every, on: on!, time: at! } : every === 'day' ? { every, time: at! } : every === 'month' ? monthly(nth, date, months, firstDay, at!, now) : { every: 'week', days, time: at!, ...(second ? { weeks: 2 as const, from: indiaDate(nextTime({ every: 'week', days, time: at! }, now)!.getTime()) } : {}) }
  return {
    goal, rule, every, days, date, nth, months, from: rule?.every === 'month' ? rule.from ?? null : null, on, time: at, second, endsOn, times, doneWhen, mode: NO_SEND.test(text) ? 'prepare' : null, missing,
    timeChoices: time && time.times.length > 1 ? time.times : [], dayChoices: once && once.days.length > 1 ? once.days : [], tooOften: repeat?.every === 'too-often',
  }
}
