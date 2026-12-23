/**
 * Dates in what a person said, worked out by code from the day it was said, in Indian time. A small model reads "kal"
 * badly, and it can mean yesterday or tomorrow: only the verb tells. When nothing tells, no date is made up.
 */
const DAY = 86_400_000
const INDIA = 330 * 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export interface DateFound { word: string; from: string; until: string }
export interface Dated { /** The same text with each date behind its word. */ text: string; dates: DateFound[]; /** Words that could be two days. */ unclear: string[] }

/** The day in India, as 2026-12-23. */
export const dayOf = (at: Date): string => new Date(at.getTime() + INDIA).toISOString().slice(0, 10)
export const showDay = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`
const plus = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
/** 0 is Monday. */
const weekday = (day: string): number => (new Date(day).getUTCDay() + 6) % 7

const DAYS: ReadonlyArray<RegExp> = [
  /^(?:mon(?:day)?|som(?:vaa?r|waa?r)|सोमवार)$/i, /^(?:tue(?:sday)?|mangal(?:vaa?r|waa?r)?|मंगलवार)$/i, /^(?:wed(?:nesday)?|budh(?:vaa?r|waa?r)|बुधवार)$/i, /^(?:thu(?:rsday)?|guru(?:vaa?r|waa?r)|गुरुवार|गुरूवार)$/i,
  /^(?:fri(?:day)?|shukra(?:vaa?r|waa?r)|शुक्रवार)$/i, /^(?:sat(?:urday)?|shani(?:vaa?r|waa?r)|शनिवार)$/i, /^(?:sun(?:day)?|ravi(?:vaa?r|waa?r)|itvaa?r|रविवार|इतवार)$/i,
]
const NAMES = String.raw`mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|(?:som|mangal|budh|guru|shukra|shani|ravi|it)[vw]aa?r|सोमवार|मंगलवार|बुधवार|गुरुवार|गुरूवार|शुक्रवार|शनिवार|रविवार|इतवार`
const NEXT = String.raw`next|coming|agl[aei]|aane wal[aei]|अगले|अगला|अगली|आने वाले`
const LAST = String.raw`last|previous|pich?hl[aei]|pichl[aei]|पिछले|पिछला|पिछली`
const EDGE = String.raw`(?<![\p{L}\p{M}\p{N}])`
const END = String.raw`(?![\p{L}\p{M}\p{N}])`
const WORDS = new RegExp(`${EDGE}(?:(day after tomorrow|day before yesterday)|(today|aaj|आज)|(tomorrow)|(yesterday)|(kal|कल)|(parson?|परसों)|(?:(${NEXT})|(${LAST})) (?:(week|hafte|haft[ae]|हफ्ते|हफ़्ते|सप्ताह)|(month|mahine|maheene|महीने)|(${NAMES}))|(?:in|after) (\\d{1,3}) (days?|weeks?)|(\\d{1,3}) (days?|weeks?) ago|(\\d{1,3}) (din|दिन|hafte|हफ्ते) (baad|में|mein|बाद|pehle|पहले)|(\\d{1,2}) (?:tareekh|tarikh|तारीख))${END}`, 'giu')

/** What the verb says: going to be, or has been. */
const AHEAD = /(?:^|[^\p{L}])(?:will|going to|shall|\p{L}{1,20}(?:unga|ungi|enge|engi|ega|egi|oge|ogi|oga|aega|ayega|honge))(?![\p{L}])|\p{L}\p{M}*(?:गा|गी|गे)(?![\p{L}\p{M}])/iu
const BEHIND = /(?:^|[^\p{L}])(?:tha|thi|the|gaya|gayi|gaye|gai|hua|hui|hue|kiya|diya|liya|aaya|aayi|aaye|mila|mili|bola|boli|kaha|bheja|bheji|was|were|did|sent|came|went|said)(?![\p{L}])|(?:था|थी|थे|गया|गई|गयी|गए|हुआ|हुई|हुए|किया|दिया|लिया|आया|आई|आए|मिला|मिली|बोला|कहा|भेजा|भेजी)(?![\p{L}\p{M}])/iu

function verb(text: string, at: number): 1 | -1 | 0 {
  const start = Math.max(0, ...['.', '\n', '!', '?', '।', ';'].map((s) => text.lastIndexOf(s, at - 1) + 1))
  const ends = ['.', '\n', '!', '?', '।', ';'].map((s) => text.indexOf(s, at)).filter((i) => i >= 0)
  const sentence = text.slice(Math.max(start, at - 200), Math.min(at + 200, ...ends))
  const [ahead, behind] = [AHEAD.test(sentence), BEHIND.test(sentence)]
  return ahead === behind ? 0 : ahead ? 1 : -1
}

export function datesIn(text: string, saidAt: Date): Dated {
  const today = dayOf(saidAt)
  const [dates, unclear]: [DateFound[], string[]] = [[], []]
  const monday = plus(today, -weekday(today))
  const month = (n: number): { from: string; until: string } => {
    const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + n]
    return { from: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), until: new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10) }
  }
  const out = text.replace(WORDS, (word: string, ...g: Array<string | number | undefined>) => {
    const at = g.findLast((x) => typeof x === 'number') as number
    const span = ((): { from: string; until: string } | null => {
      const one = (n: number): { from: string; until: string } => ({ from: plus(today, n), until: plus(today, n) })
      if (g[0]) return one(/after/i.test(String(g[0])) ? 2 : -2)
      if (g[1]) return one(0)
      if (g[2]) return one(1)
      if (g[3]) return one(-1)
      if (g[4] || g[5]) { const v = verb(text, at); return v === 0 ? null : one(v * (g[5] ? 2 : 1)) }
      const way = g[6] ? 1 : g[7] ? -1 : 0
      if (g[8]) return { from: plus(monday, way * 7), until: plus(monday, way * 7 + 6) }
      if (g[9]) return month(way)
      // "Next Friday" is the one in the coming week, not the day after tomorrow.
      if (g[10]) { const d = DAYS.findIndex((x) => x.test(String(g[10]))); return one(Math.round((Date.parse(plus(monday, way * 7 + d)) - Date.parse(today)) / DAY)) }
      if (g[11]) return one(Number(g[11]) * (/week/i.test(String(g[12])) ? 7 : 1))
      if (g[13]) return one(-Number(g[13]) * (/week/i.test(String(g[14])) ? 7 : 1))
      if (g[15]) return one(Number(g[15]) * (/haf|हफ/i.test(String(g[16])) ? 7 : 1) * (/pehle|पहले/i.test(String(g[17])) ? -1 : 1))
      if (g[18]) return dayInMonth(Number(g[18]), today, verb(text, at))
      return null
    })()
    if (!span) { unclear.push(word); return word }
    dates.push({ word, ...span })
    return `${word} (${span.from === span.until ? showDay(span.from) : `${showDay(span.from)} to ${showDay(span.until)}`})`
  })
  return { text: out, dates, unclear }
}

/** "15 tareekh": the next one, or the last one when the verb looks back. */
function dayInMonth(d: number, today: string, way: 1 | -1 | 0): { from: string; until: string } | null {
  if (d < 1 || d > 31) return null
  const [y, m, now] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10))]
  for (let n = 0; n < 4; n++) {
    const move = way === -1 ? (d <= now ? 0 : -1) - n : (d >= now ? 0 : 1) + n
    const at = new Date(Date.UTC(y, m + move, d))
    if (at.getUTCDate() === d) { const day = at.toISOString().slice(0, 10); return { from: day, until: day } }
  }
  return null
}

const MONTH_WORDS = ['jan(?:uary|vari|wari)?|जनवरी', 'feb(?:ruary)?|farvari|फ़?रवरी|फरवरी', 'mar(?:ch)?|मार्च', 'apr(?:il)?|aprail|अप्रैल', 'may|mai|मई', 'june?|जून', 'july?|julai|जुलाई', 'aug(?:ust)?|agast|अगस्त', 'sept?(?:ember)?|sitambar|सितंबर|सितम्बर', 'oct(?:ober)?|aktubar|अक्टूबर|अक्तूबर', 'nov(?:ember)?|navambar|नवंबर|नवम्बर', 'dec(?:ember)?|disambar|दिसंबर|दिसम्बर']
const WRITTEN = new RegExp(`${EDGE}(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_WORDS.join('|')})(?:,?\\s+(\\d{4}))?${END}|${EDGE}(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4})${END}`, 'giu')
/** Dates that are written out: "31 March", "31/03/2027". Without a year it is the next one. */
function written(text: string, today: string): DateFound[] {
  return [...text.matchAll(WRITTEN)].flatMap((m): DateFound[] => {
    const month = m[2] ? MONTH_WORDS.findIndex((w) => new RegExp(`^(?:${w})$`, 'iu').test(m[2]!)) : Number(m[5]) - 1
    const [day, year] = [Number(m[1] ?? m[4]), Number(m[3] ?? m[6] ?? today.slice(0, 4))]
    const make = (y: number): string | null => { const d = new Date(Date.UTC(y, month, day)); return d.getUTCMonth() === month && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null }
    const at = make(year)
    const next = at !== null && !m[3] && !m[6] && at < today ? make(year + 1) : at
    return next ? [{ word: m[0], from: next, until: next }] : []
  })
}

/** From when, and until when, a fact is true, when the text says so itself. */
export function spanOf(text: string, saidAt: Date): { from: string; until: string | null } {
  const dates = [...datesIn(text, saidAt).dates, ...written(text, dayOf(saidAt))]
  const near = (d: DateFound, after: RegExp, before: RegExp): boolean => { const i = text.indexOf(d.word); return after.test(text.slice(i + d.word.length, i + d.word.length + 6)) || before.test(text.slice(Math.max(0, i - 10), i)) }
  const until = dates.find((d) => near(d, /^\s*(?:tak|तक)/i, /(?:until|till|by|upto|up to)\s*$/i))
  const from = dates.find((d) => near(d, /^\s*(?:se|से)(?![\p{L}])/iu, /(?:from|since|starting)\s*$/i))
  // A thing that happens on a day is over after that day.
  const event = /meeting|visit|call|leave|chhutti|delivery|site\s?par|milna|baithak|मीटिंग|बैठक|छुट्टी|मिलना/i.test(text) ? dates.filter((d) => d.until >= dayOf(saidAt)).at(-1) : undefined
  return { from: from?.from ?? dayOf(saidAt), until: until?.until ?? (from ? null : event?.until ?? null) }
}
