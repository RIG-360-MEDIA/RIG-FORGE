import { sha256Hex } from './canonical'

/** An event as Google keeps it, with what is needed to see whether somebody changed it since. */
export interface RawEvent {
  summary?: string | null; description?: string | null; location?: string | null; status?: string | null; recurrence?: string[] | null
  start?: { dateTime?: string | null; date?: string | null } | null
  end?: { dateTime?: string | null; date?: string | null } | null
  attendees?: ReadonlyArray<{ email?: string | null; self?: boolean | null }> | null
  attachments?: readonly unknown[] | null
}
export interface EventNow { title: string; start: string; end: string; guests: string[]; cancelled: boolean; place: string; notes: string; /** It repeats or holds files: more than Forge ever puts there. */ more: boolean; /** Whose calendar it is, when it is not Google's. */ keptBy?: string }

export function eventNow(e: RawEvent): EventNow {
  return {
    title: e.summary ?? '(untitled)', start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '',
    guests: (e.attendees ?? []).flatMap((x) => (x.email && !x.self ? [x.email] : [])), cancelled: e.status === 'cancelled',
    place: e.location ?? '', notes: e.description ?? '', more: (e.recurrence ?? []).length > 0 || (e.attachments ?? []).length > 0,
  }
}

/** An event as the look for changes needs it. */
export interface EventSeen { id: string; /** One event that repeats is one thing, however many days it has. */ series: string | null; title: string; start: string; end: string; cancelled: boolean; created: string; updated: string; /** Who invites. null: Google does not say, or the invitation came by email and could name anybody. */ by: { address: string; me: boolean } | null }
export interface SeenAtGoogle extends RawEvent { id?: string | null; recurringEventId?: string | null; created?: string | null; updated?: string | null; organizer?: { email?: string | null; self?: boolean | null } | null }
/** Google gives an event that did not begin in a Google calendar a number of its own kind. Its organizer is only what the email said. */
const cameByMail = (id: string): boolean => id.startsWith('_')
export const eventSeen = (e: SeenAtGoogle): EventSeen => ({
  id: e.id ?? '', series: e.recurringEventId ?? null, title: e.summary || '(no title)', start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '',
  cancelled: e.status === 'cancelled', created: e.created ?? '', updated: e.updated ?? '',
  by: e.organizer?.self ? { address: e.organizer.email ?? '', me: true } : e.organizer?.email && !cameByMail(e.id ?? '_') ? { address: e.organizer.email, me: false } : null,
})
export interface FileSeen { id: string; name: string; at: string; folder: string | null; folderId: string | null; by: string | null; /** The owner's address, and whether that is the person. A file in a shared drive has none. */ owner: string | null; mine: boolean }

const moment = (s: string): string => (Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : s)
/** How an event stands, in small plain values: two of these can be compared later. The notes may be long, so only their mark is kept. */
export const leftAs = (e: EventNow): Record<string, string> => ({
  title: e.title, begin: moment(e.start), end: moment(e.end), place: e.place, notes: sha256Hex(e.notes), guests: sha256Hex([...e.guests].sort().join('\n')), more: String(e.more),
})
const PART: Readonly<Record<string, string>> = { title: 'the title', begin: 'the time it begins', end: 'the time it ends', place: 'the place', notes: 'the notes', guests: 'the guests', more: 'a file or a repeat' }
/** What is not as Forge left it any more, or null. It names the part and never repeats what somebody wrote there. */
export function changedEvent(still: unknown, now: EventNow | null): string | null {
  if (!now || now.cancelled) return 'it is not in the calendar any more.'
  const was = (typeof still === 'object' && still !== null ? still : {}) as Record<string, unknown>
  const other = Object.entries(leftAs(now)).filter(([k, v]) => was[k] !== v).map(([k]) => PART[k])
  return other.length > 0 ? `not the same any more: ${other.join(', ')}.` : null
}
