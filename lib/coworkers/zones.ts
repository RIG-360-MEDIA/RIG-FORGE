/** Days and clock times in the person's own time zone. India unless their calendar says something else. Plain sums on top of the zone tables the machine has. */
export const INDIA = 'Asia/Kolkata'
export interface Local { /** 2027-01-15 */ date: string; /** 09:30 */ time: string; /** 1 is Monday, 7 is Sunday */ weekday: number }

const DAY = 86_400_000
const made = new Map<string, Intl.DateTimeFormat>()
function formatOf(zone: string): Intl.DateTimeFormat {
  const known = made.get(zone)
  if (known) return known
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  made.set(zone, f)
  return f
}
/** A zone this machine does not know counts as India. */
export function goodZone(zone: string | null | undefined): string {
  if (!zone) return INDIA
  try { formatOf(zone); return zone } catch { return INDIA }
}
export const weekdayOf = (date: string): number => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1
export const plusDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)

export function inZone(ms: number, zone: string): Local {
  const p = Object.fromEntries(formatOf(zone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  const date = `${p.year!.padStart(4, '0')}-${p.month}-${p.day}`
  return { date, time: `${p.hour}:${p.minute}`, weekday: weekdayOf(date) }
}
/** The moment when it is this day and time there. Where clocks are put forward, an hour that does not exist becomes the one after it. */
export function atIn(date: string, time: string, zone: string): number {
  const want = Date.parse(`${date}T${time}:00Z`)
  const shift = (ms: number): number => { const l = inZone(ms, zone); return Date.parse(`${l.date}T${l.time}:00Z`) - ms }
  const before = want - shift(want - DAY)
  for (const t of [before, want - shift(want + DAY)]) { const l = inZone(t, zone); if (l.date === date && l.time === time) return t }
  return before
}
/** 2027-01-15T09:30:00+05:30 */
export function isoIn(ms: number, zone: string): string {
  const l = inZone(ms, zone)
  const off = Math.round((Date.parse(`${l.date}T${l.time}:00Z`) - Math.floor(ms / 60_000) * 60_000) / 60_000)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${l.date}T${l.time}:00${off < 0 ? '-' : '+'}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Friday 15 January 2027 */
export const dayInWords = (date: string): string => `${DAYS[weekdayOf(date) - 1]} ${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`
