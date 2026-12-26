/**
 * A reminder as a calendar file (RFC 5545), for the calendar of the person's phone or PC. Forge needs no rights in that
 * calendar: the person opens the file and presses Add. A date that was moved keeps its id, so adding the file again
 * moves it there too instead of making a second one.
 */
import { hoursBefore, momentOf, type ReminderView } from './reminders'

type Dates = Pick<ReminderView, 'title' | 'draft' | 'fromOutside'> & { dates: ReadonlyArray<Pick<ReminderView['dates'][number], 'id' | 'on' | 'time' | 'what' | 'daysBefore' | 'state' | 'due'>> }
const HALF_HOUR = 30 * 60_000

const stamp = (d: Date): string => d.toISOString().replace(/[-:]|\.\d{3}/g, '')
const plain = (s: string): string => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
/** At most 75 bytes on a line, and never cut inside a letter: Hindi letters take three bytes each. */
function folded(line: string): string {
  const out: string[] = ['']
  let size = 0
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(line)) {
    const n = Buffer.byteLength(segment)
    if (size + n > 74) { out.push(''); size = 0 }
    out[out.length - 1] += segment
    size += n
  }
  return out.join('\r\n ')
}

/** The dates that are still to come, or null when there is none. `link`: where the reminder stands in Forge. */
export function calendarFile(r: Dates, now: Date, link: string): string | null {
  const open = r.dates.flatMap((d) => { const at = momentOf(d.on, d.time); return at && at > now && (d.state === 'open' || d.state === 'told') ? [{ ...d, at }] : [] })
  if (open.length === 0) return null
  const events = open.flatMap((d) => {
    const first = d.due ? hoursBefore(d.at) : d.at
    const rings = [...(d.daysBefore ? [new Date(d.at.getTime() - d.daysBefore * 86_400_000)] : []), first].filter((x) => x > now)
    const about = [d.what === r.title ? '' : r.title, r.draft ? 'A text lies ready in Forge.' : '', r.fromOutside ? 'The date comes from a file, website or email. Check it.' : '', link].filter(Boolean).join('\n')
    // What is due by a time ends there: in the calendar it fills the half hour before.
    const [from, to] = d.due ? [new Date(d.at.getTime() - HALF_HOUR), d.at] : [d.at, new Date(d.at.getTime() + HALF_HOUR)]
    return [
      'BEGIN:VEVENT', `UID:${d.id}@rig-forge`, `DTSTAMP:${stamp(now)}`, `SEQUENCE:${Math.floor(now.getTime() / 1000)}`, `DTSTART:${stamp(from)}`, `DTEND:${stamp(to)}`, `SUMMARY:${plain(d.due ? `By ${d.time}: ${d.what}` : d.what)}`, `DESCRIPTION:${plain(about)}`, 'TRANSP:TRANSPARENT',
      ...(rings.length > 0 ? rings : [from]).flatMap((x) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${plain(d.what)}`, `TRIGGER;VALUE=DATE-TIME:${stamp(x)}`, 'END:VALARM']),
      'END:VEVENT',
    ]
  })
  return `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RIG Forge//Coworkers//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...events, 'END:VCALENDAR'].map(folded).join('\r\n')}\r\n`
}
