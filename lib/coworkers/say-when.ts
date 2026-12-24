/**
 * Days and times as people say them, in English, Hindi and Hindi in English letters: "by Friday", "kal subah 9 baje",
 * "हर सोमवार". Read by code, never guessed: what can mean two things gives both, and what is not said stays open.
 */
import { indiaDate } from './when'

const DAY = 86_400_000
const DIGITS = '०१२३४५६७८९'
/** One spelling: normal digits, small letters, and signs that Hindi keyboards write in two ways. */
export const plainText = (t: string): string => t.normalize('NFC').replace(/[०-९]/g, (d) => String(DIGITS.indexOf(d))).replace(/़/g, '').replace(/ँ/g, 'ं').replace(/[‘’]/g, "'").toLowerCase()

/** Word borders that also hold for Hindi letters. */
const word = (list: string): string => `(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`
const has = (t: string, list: string): boolean => new RegExp(word(list), 'u').test(t)

const DAYS: readonly string[] = [
  'mondays?|mon|somvaar|somvar|somwar|सोमवार', 'tuesdays?|tues?|mangalvaar|mangalvar|mangalwar|मंगलवार|मंगल', 'wednesdays?|wed|budhvaar|budhvar|budhwar|बुधवार', 'thursdays?|thurs?|guruvaar|guruvar|guruwar|brihaspativar|गुरुवार|गुरूवार|बृहस्पतिवार',
  'fridays?|fri|shukravaar|shukravar|shukrawar|शुक्रवार', 'saturdays?|shanivaar|shanivar|shaniwar|शनिवार', 'sundays?|ravivaar|ravivar|raviwar|itvaar|itwar|रविवार|इतवार',
]
const MONTHS: readonly string[] = [
  'january|jan|janvari|janwari|जनवरी', 'february|feb|farvari|farwari|फरवरी', 'march|mar|मार्च', 'april|apr|aprail|अप्रैल', 'may|मई', 'june|jun|जून', 'july|jul|julai|जुलाई', 'august|aug|agast|अगस्त',
  'september|sept?|sitambar|सितंबर|सितम्बर', 'october|oct|aktubar|अक्टूबर', 'november|nov|navambar|नवंबर|नवम्बर', 'december|dec|disambar|दिसंबर|दिसम्बर',
]
const NUMBERS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10, barah: 12, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, बारह: 12 }
const COUNT = `\\d{1,2}|${Object.keys(NUMBERS).join('|')}`
const countOf = (s: string): number => NUMBERS[s] ?? Number(s)

const dateOf = (y: number, m: number, d: number): string | null => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null }
const plus = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
/** 1 is Monday. */
export const weekdayOf = (day: string): number => ((new Date(day).getUTCDay() + 6) % 7) + 1

export interface DayRead { /** Every day it may mean, soonest first. */ days: string[]; words: string }

/** Every day named in the text. `said`: when it was said; days without a year or a date count from there. */
export function readDays(text: string, said: Date): DayRead[] {
  const today = indiaDate(said.getTime())
  const [y, mo] = today.split('-').map(Number) as [number, number]
  let t = plainText(text)
  const out: Array<DayRead & { at: number }> = []
  const take = (re: RegExp, days: (m: RegExpExecArray) => Array<string | null>): void => {
    for (const m of [...t.matchAll(re)] as RegExpExecArray[]) {
      const found = [...new Set(days(m).filter((d): d is string => d !== null))].sort()
      if (found.length === 0) continue
      out.push({ days: found, words: m[0].trim(), at: m.index })
      t = t.slice(0, m.index) + ' '.repeat(m[0].length) + t.slice(m.index + m[0].length) // so "5 January 2027" is not read twice
    }
  }
  /** This year, or the next when that day is over. */
  const soon = (m: number, d: number): string | null => { const a = dateOf(y, m, d); return a !== null && a < today ? dateOf(y + 1, m, d) : a }
  const year = (s: string | undefined): number | null => (s ? (s.length === 2 ? 2000 + Number(s) : Number(s)) : null)
  take(/(?<!\d)(20\d\d)-(\d{2})-(\d{2})(?!\d)/gu, (m) => [dateOf(Number(m[1]), Number(m[2]), Number(m[3]))])
  // In India the day comes first.
  take(/(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](20\d\d|\d\d)(?!\d)/gu, (m) => [dateOf(year(m[3])!, Number(m[2]), Number(m[1]))])
  for (const [i, names] of MONTHS.entries()) {
    const of = (d: string, yr: string | undefined): string | null => (year(yr) !== null ? dateOf(year(yr)!, i + 1, Number(d)) : soon(i + 1, Number(d)))
    take(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${word(names)}(?:,? (20\\d\\d))?`, 'gu'), (m) => [of(m[1]!, m[2])])
    take(new RegExp(`${word(names)} (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,? (20\\d\\d))?`, 'gu'), (m) => [of(m[1]!, m[2])])
  }
  take(new RegExp(`(?<!\\d)(\\d{1,2})(?: ?(?:st|nd|rd|th)(?![\\p{L}])| ${word('tarikh|taareekh|tareekh|तारीख')})`, 'gu'), (m) => {
    const d = Number(m[1])
    const now = dateOf(y, mo, d)
    return [now !== null && now >= today ? now : dateOf(mo === 12 ? y + 1 : y, (mo % 12) + 1, d)]
  })
  take(new RegExp(word('day after tomorrow|parson|parso|परसों'), 'gu'), () => [plus(today, 2)])
  take(new RegExp(word('today|tonight|aaj|आज'), 'gu'), () => [today])
  take(new RegExp(word('tomorrow|kal|कल'), 'gu'), () => [plus(today, 1)])
  take(new RegExp(`${word(`(?:in|within|after)`)} (${COUNT}) ${word('days?')}|(?<![\\p{L}\\p{M}\\p{N}])(${COUNT}) ${word('din|dino|dinon|दिन|दिनों')} ${word('mein|me|baad|ke baad|ke andar|में|बाद|के बाद|के अंदर')}`, 'gu'), (m) => [plus(today, countOf((m[1] ?? m[2])!))])
  take(new RegExp(word('end of (?:the|this) month|month end|mahine ke ant|mahine ke aakhir|महीने के अंत|महीने के आखिर'), 'gu'), () => [new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)])
  for (const [i, names] of DAYS.entries()) {
    take(new RegExp(`(?:${word('(?:the )?next|agle|agla|अगले|अगला')} )?${word(names)}`, 'gu'), (m) => {
      const ahead = (i + 1 - weekdayOf(today) + 7) % 7
      const next = /^(?:the )?next|^agl|^अगल/u.test(m[0])
      // "Friday", said on a Friday, and "next Friday" can both mean two days.
      return next || ahead === 0 ? [plus(today, ahead === 0 ? 0 : ahead), plus(today, ahead + 7)].filter((d) => !(next && d === today)) : [plus(today, ahead)]
    })
  }
  return out.sort((a, b) => a.at - b.at).map(({ days, words }) => ({ days, words }))
}

export interface TimeRead { /** One when it is clear; two when morning or evening was not said. */ times: string[]; words: string }
const MORNING = 'morning|subah|savere|सुबह|सवेरे'
const LATER = 'evening|afternoon|night|shaam|sham|raat|dopahar|शाम|रात|दोपहर'
const two = (n: number): string => String(n).padStart(2, '0')

export function readTime(text: string): TimeRead | null {
  // "by 5 January" is a day, not five o'clock.
  const t = readDays(text, new Date(0)).reduce((s, d) => s.replace(d.words, ' '.repeat(d.words.length)), plainText(text))
  const noon = new RegExp(word('noon|midday'), 'u').exec(t)
  if (noon) return { times: ['12:00'], words: noon[0] }
  const part = `${MORNING}|${LATER}`
  const m = new RegExp(`(?:(?<before>${word(part)}) (?:ko |mein |me |ke |में |को |के )?(?:at )?)?(?<at>${word('at|by')} )?(?<![\\d./-])(?<h>\\d{1,2})(?:[:.](?<m>\\d{2}))?(?![\\d/]|[.:-]\\d)(?: ?(?<ap>a\\.?m|p\\.?m)(?![\\p{L}])\\.?)?(?<baje> ?${word("o'clock|baje|bajey|बजे")})?(?: (?:in the |in |ko |को )?(?<after>${word(part)}))?`, 'gu')
  for (const x of t.matchAll(m)) {
    const g = x.groups as Record<string, string | undefined>
    if (!g.at && !g.ap && !g.baje && !g.m && !g.before) continue // "3 tenders" is not three o'clock
    const [h, min] = [Number(g.h), Number(g.m ?? 0)]
    if (h > 23 || min > 59) continue
    const said = g.before ?? g.after ?? ''
    const words = x[0].trim()
    if (h > 12 || h === 0 || (g.m !== undefined && g.h!.length === 2 && h < 10)) return { times: [`${two(h)}:${two(min)}`], words }
    const am = `${two(h % 12)}:${two(min)}`
    const pm = `${two((h % 12) + 12)}:${two(min)}`
    if (g.ap ? g.ap.startsWith('a') : has(said, MORNING)) return { times: [am], words }
    if (g.ap ? g.ap.startsWith('p') : has(said, LATER)) return { times: [/raat|night|रात/u.test(said) && (h === 12 || h < 5) ? am : pm], words }
    return { times: [am, pm], words }
  }
  return null
}

/** "Only 5 times", "for three weeks": how long a repeating job goes on. Not "5 times a day", which is how often. */
export interface LengthRead { times: number | null; /** So many days from today, today counted. */ days: number | null; words: string }
export function readLength(text: string): LengthRead | null {
  const t = plainText(text)
  const lead = `(?:${word('only|just|at most|for|a total of|sirf|keval|केवल|सिर्फ')} )`
  const m = new RegExp(`(?:${lead}(${COUNT}) ${word('times|baar|bar|बार')}|(?<![\\p{L}\\p{M}\\p{N}])(${COUNT}) ${word('times|baar|bar|बार')}(?= ?(?:$|[.,;!]|${word('in all|altogether|in total|only|tak|hi|तक|ही')})))(?: ${word('in all|altogether|in total|only|tak|hi|तक|ही')})?`, 'u').exec(t)
  if (m && !new RegExp(`${word('a day|per day|daily|each day|din me|din mein|roz|दिन में|रोज')} ?$`, 'u').test(t.slice(0, m.index)) && !new RegExp(`^ ?${word('a|per|each|every|in a|din|दिन')}`, 'u').test(t.slice(m.index + m[0].length))) return { times: countOf((m[1] ?? m[2])!), days: null, words: m[0].trim() }
  const d = new RegExp(`${word('for|for the next|agle|अगले')} (${COUNT}) (?:(${word('days?|din|dino|दिन|दिनों')})|(${word('weeks?|hafte|hafton|हफ्ते|हफ्तों|सप्ताह')}))(?: ${word('tak|तक|ke liye|के लिए')})?|(?<![\\p{L}\\p{M}\\p{N}])(${COUNT}) (?:(${word('din|dino|दिन|दिनों')})|(${word('hafte|hafton|हफ्ते|हफ्तों|सप्ताह')})) ${word('tak|तक|ke liye|के लिए')}`, 'u').exec(t)
  return d ? { times: null, days: countOf((d[1] ?? d[4])!) * (d[2] ?? d[5] ? 1 : 7), words: d[0].trim() } : null
}

export interface Nth { nth: 1 | 2 | 3 | 4 | 'last'; day: number | 'working' }
const NTH: ReadonlyArray<readonly [Nth['nth'], string]> = [
  [1, 'first|1st|pehla|pehle|pahla|pahle|पहला|पहले'], [2, 'second|2nd|doosra|dusra|doosre|dusre|दूसरा|दूसरे'], [3, 'third|3rd|teesra|tisra|teesre|tisre|तीसरा|तीसरे'],
  [4, 'fourth|4th|chautha|chauthe|चौथा|चौथे'], ['last', 'last|final|aakhiri|aakhri|akhiri|akhri|antim|आखिरी|आखरी|अंतिम'],
]
const WORKDAY = 'working days?|work ?days?|weekdays?|business days?|kaam ka din|kaam ke din|kaamkaaji din|kamkaji din|कामकाजी दिन|कार्य दिवस|कार्यदिवस|काम का दिन|काम के दिन'
const MONTH = 'months?|mahine|mahina|maah|महीने|महीना|माह'
/** Names for so many months, from the rarest. */
const SPANS: ReadonlyArray<readonly [number, string]> = [
  [12, `(?:(?:every|each|per|har|हर|प्रत्येक) (?:year|saal|sal|साल|वर्ष))|yearly|annually|saalana|salana|सालाना|वार्षिक`], [6, '(?:(?:every|each) )?half[- ]?year(?:ly)?|(?:har )?chhamahi|chhahmahi|(?:हर )?छमाही'],
  [3, '(?:(?:every|each) )?quarter(?:ly)?|(?:har )?timahi|(?:हर )?तिमाही'],
]
export interface RepeatRead { every: 'day' | 'week' | 'month' | 'too-often'; days: number[]; date: number | null; /** "The second Tuesday", "the last working day" of the month. */ nth: Nth | null; /** 3: only every third month. */ months: number; second: boolean; words: string[] }
const EACH = 'every|each|har|हर|प्रत्येक|prati'
/** "every Monday and Thursday", "roz", "हर महीने 5 तारीख". Null when nothing says that it repeats. */
export function readRepeat(text: string): RepeatRead | null {
  const t = plainText(text)
  const words: string[] = []
  const find = (re: string): RegExpExecArray | null => { const m = new RegExp(re, 'u').exec(t); if (m) words.push(m[0].trim()); return m }
  const none = { days: [], date: null, nth: null, months: 1, second: false }
  if (find(`${word(EACH)} (?:(?:${COUNT}) )?${word('minutes?|hours?|ghante|ghanta|घंटे|मिनट')}|${word('hourly')}`)) return { every: 'too-often', ...none, words }
  const second = find(`${word(EACH)} ${word('second|other|two|2|do|दो|दूसरे|dusre')} ${word('weeks?|hafte|hafton|हफ्ते|सप्ताह')}|${word('fortnightly|every fortnight|bi-?weekly')}`) !== null
  const names = DAYS.join('|')
  const nths = NTH.map(([, w]) => w).join('|')
  const span = SPANS.find(([, w]) => find(word(w)) !== null)?.[0]
  const many = span ? null : find(`${word(EACH)} (?:(${COUNT}|other|second|doosre|dusre|दूसरे) )?${word(MONTH)}|${word('monthly')}`)
  // "Every last Friday of the month": the word for each stands before the day.
  const one = `(?:${word('on|on the|the|ke|ka|ki|के|का|की')} )?(${word(nths)}) (${word(`${names}|${WORKDAY}`)})(?: ${word('of (?:the|a) month|of')})?`
  const alone = span || many ? null : find(`${word(EACH)} ${one}(?<= of (?:the|a) month)`)
  if (span || many || alone) {
    const n = alone ?? find(one)
    const months = span ?? (many?.[1] ? (NUMBERS[many[1]] ?? (Number(many[1]) || 2)) : 1)
    if (months < 1 || months > 12) return { every: 'month', ...none, words }
    if (n) return { every: 'month', ...none, months, nth: { nth: NTH.find(([, w]) => new RegExp(`^${word(w)}$`, 'u').test(n[1]!))![0], day: new RegExp(`^${word(WORKDAY)}$`, 'u').test(n[2]!) ? 'working' : DAYS.findIndex((d) => new RegExp(`^${word(d)}$`, 'u').test(n[2]!)) + 1 }, words }
    // "At the end of every month" is its last day, whichever that is.
    if (find(`${word('(?:at |by |on )?the (?:end|last day)(?: of)?|month end|(?:ke|ki|ka) (?:ant|aakhir|akhir|aakhiri din|akhri din)(?: mein| me)?|(?:के|का|की) (?:अंत|आखिर|आखिरी दिन|अंतिम दिन)(?: में)?')}`)) return { every: 'month', ...none, months, date: 31, words }
    const d = find(`(?:${word('on|the|on the|ki|की')} )?(?<!\\d)(\\d{1,2})(?: ?(?:st|nd|rd|th)(?![\\p{L}])| ${word('tarikh|taareekh|tareekh|तारीख')})(?! (?:of )?${word(MONTHS.join('|'))})`)
    return { every: 'month', ...none, months, date: d && Number(d[1]) >= 1 && Number(d[1]) <= 31 ? Number(d[1]) : null, words }
  }
  const range = find(`(?:${word('from')} )?${word(names)} ${word('to|se|से')} ${word(names)}(?: ${word('tak|तक')})?`)
  const listed = range ? null : find(`(?:${word(EACH)} )(?:${word('second|other')} )?${word(names)}(?:(?:,? ${word('and|aur|or|और|व|&')} |, ?)${word(names)})*|(?<![\\p{L}\\p{M}])(?:on )?(?:${names.split('|').filter((n) => n.endsWith('s?')).map((n) => n.replace('s?', 's')).join('|')})(?![\\p{L}\\p{M}])`)
  const got = (s: string): number[] => DAYS.map((d, i) => [new RegExp(word(d), 'u').exec(s)?.index ?? -1, i + 1] as const).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]).map(([, d]) => d)
  if (range) { const [a, b] = got(range[0]); if (a && b && a < b) return { every: 'week', ...none, days: Array.from({ length: b - a + 1 }, (_, i) => a + i), second, words } }
  if (listed) return { every: 'week', ...none, days: got(listed[0]).sort(), second: second || /second|other/.test(listed[0]), words }
  if (find(`(?:${word(EACH)} )?${word('weekdays?|working days?|kaam ke din')}`)) return { every: 'week', ...none, days: [1, 2, 3, 4, 5], second, words }
  if (second || find(`${word(EACH)} ${word('weeks?|hafte|hafta|हफ्ते|हफ्ता|सप्ताह')}|${word('weekly')}`)) {
    const d = find(`(?:${word('on')} )?${word(names)}`)
    return { every: 'week', ...none, days: d ? got(d[0]) : [], second, words }
  }
  if (find(`${word(EACH)} ${word(`days?|din|roz|दिन|रोज|morning|evening|subah|shaam|sham|night|सुबह|शाम`)}|${word('daily|roz|rozana|rojana|रोज|रोजाना|प्रतिदिन|pratidin')}`)) return { every: 'day', ...none, words }
  return null
}
