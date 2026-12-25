/**
 * What an ordinary field of a page takes, known before anything is put in it. A field of the kind "date" only takes
 * 2027-03-31, and silently stays empty for anything else. A date in plain words is turned into that when it can be read
 * in one way only. "03/04/2027" cannot: it is never guessed.
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const two = (n) => String(n).padStart(2, '0')
/** A whole name, or its usual short form. "Mark" is no month. */
const placeOf = (names, word, short) => names.findIndex((n) => n === word || n.slice(0, 3) === word || short.includes(word) && n.startsWith(word))

/** "3 March 2027" and "25/03/2027" give 2027-03-03 and 2027-03-25. Null: not one day, or day and month could be swapped. */
export function plainDate(text) {
  let t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  const weekday = /^([a-z]+)(?:,\s*|\s+)(?=.*\d)/.exec(t), of = weekday ? placeOf(DAYS, weekday[1], ['tues', 'thur', 'thurs']) : -1
  if (of >= 0) t = t.slice(weekday[0].length)
  let y = 0, m = 0, d = 0, x
  if ((x = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(t))) [y, m, d] = [+x[1], +x[3], +x[4]]
  else if ((x = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(t))) {
    const [a, b] = [+x[1], +x[3]]
    if (a <= 12 && b <= 12 && a !== b) return null
    ;[y, m, d] = [+x[4], a > 12 ? b : a, a > 12 ? a : b]
  } else if ((x = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)?[ -]?([a-z]+)\.?,?[ -]?(\d{4})$/.exec(t))) [y, m, d] = [+x[3], placeOf(MONTHS, x[2], ['sept']) + 1, +x[1]]
  else if ((x = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(t))) [y, m, d] = [+x[3], placeOf(MONTHS, x[1], ['sept']) + 1, +x[2]]
  const day = new Date(Date.UTC(y, m - 1, d))
  if (m < 1 || y < 1900 || y > 2200 || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) return null
  // A weekday that does not belong to this date: one of the two is wrong, and nobody here knows which.
  return of >= 0 && day.getUTCDay() !== of ? null : `${y}-${two(m)}-${two(d)}`
}

const NUMBER = /^-?(\d+(\.\d+)?|\.\d+)(e[-+]?\d+)?$/i
const KINDS = {
  date: [/^\d{4}-\d\d-\d\d$/, 'a date like 2027-03-31'],
  time: [/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'a time like 18:30'],
  'datetime-local': [/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/, 'a date and time like 2027-03-31T18:30'],
  month: [/^\d{4}-(0[1-9]|1[0-2])$/, 'a month like 2027-03'],
  week: [/^\d{4}-W\d\d$/, 'a week like 2027-W13'],
  number: [NUMBER, 'only a number like 12.5, without words or commas'],
  range: [NUMBER, 'only a number like 12.5, without words or commas'],
  color: [/^#[0-9a-f]{6}$/, 'a colour like #1a2b3c'],
}
/** What this kind of field takes, in a few words. Null for a field that takes any text. */
export const takes = (type) => (Object.hasOwn(KINDS, type) ? KINDS[type][1] : null)
/** The value as the field takes it, or null. Emptying a field always works. */
export function fitting(type, value) {
  const v = String(value)
  if (v === '' || !Object.hasOwn(KINDS, type)) return v
  if (type === 'date') return plainDate(v)
  return KINDS[type][0].test(v.trim()) ? v.trim() : null
}
