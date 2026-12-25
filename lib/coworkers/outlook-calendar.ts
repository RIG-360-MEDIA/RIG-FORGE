/** One person's Outlook calendar, with the same handles as the Google one (google.ts), so that every calendar tool works with either. */
import type { Busy, EventIn, GoogleDoor } from './google'
import type { EventNow } from './google-event'
import { type Graph, type GraphAnswer, type GraphAsk, type GraphWho, records, seg, text, within } from './graph'
import { LIST_MAX } from './look-back'
import { NotDoneError } from './tools'
import { atIn, goodZone, INDIA, isoIn } from './zones'

const PART = 'calendar'
/** Every time comes back in one zone, whoever made the event, and the number of an event stays: learn.microsoft.com/graph/api/resources/event */
const HEADERS = { prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", IdType="ImmutableId"' }
const FIELDS = 'id,subject,start,end,isAllDay,isCancelled,isOrganizer,location,body,attendees,organizer,recurrence,type,hasAttachments,showAs,transactionId,webLink,onlineMeeting'
const UNTITLED = '(untitled)'

/** Outlook may keep the name Windows gives a zone: learn.microsoft.com/windows-hardware/manufacture/desktop/default-time-zones. */
const WINDOWS: Readonly<Record<string, string>> = {
  'India Standard Time': INDIA, 'Sri Lanka Standard Time': 'Asia/Colombo', 'Nepal Standard Time': 'Asia/Kathmandu', 'Bangladesh Standard Time': 'Asia/Dhaka', 'Pakistan Standard Time': 'Asia/Karachi', 'West Asia Standard Time': 'Asia/Tashkent',
  'Arabian Standard Time': 'Asia/Dubai', 'Arab Standard Time': 'Asia/Riyadh', 'Arabic Standard Time': 'Asia/Baghdad', 'E. Africa Standard Time': 'Africa/Nairobi', 'South Africa Standard Time': 'Africa/Johannesburg', 'Egypt Standard Time': 'Africa/Cairo',
  'Singapore Standard Time': 'Asia/Singapore', 'SE Asia Standard Time': 'Asia/Bangkok', 'China Standard Time': 'Asia/Shanghai', 'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'AUS Eastern Standard Time': 'Australia/Sydney', 'New Zealand Standard Time': 'Pacific/Auckland',
  UTC: 'UTC', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest', 'Central European Standard Time': 'Europe/Warsaw', 'FLE Standard Time': 'Europe/Helsinki', 'GTB Standard Time': 'Europe/Athens', 'Russian Standard Time': 'Europe/Moscow',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles',
}
const utc = (iso: string): { dateTime: string; timeZone: string } => ({ dateTime: new Date(iso).toISOString().slice(0, 19), timeZone: 'UTC' })
const msOf = (v: unknown): number => Date.parse(`${text(within(v).dateTime).slice(0, 19)}Z`)
const addressOf = (v: unknown): string => text(within(within(v).emailAddress).address)
type Raw = Record<string, unknown>

export function outlookCalendar(g: Graph) {
  const ask = (w: GraphWho, a: GraphAsk): Promise<GraphAnswer> => g.ask(w, PART, { ...a, headers: HEADERS })
  const zone = async (w: GraphWho): Promise<string> => {
    const { body } = await ask(w, { path: '/me/mailboxSettings', query: { $select: 'timeZone' } })
    const said = text(body.timeZone)
    return WINDOWS[said] ?? (said.includes('/') ? said : '')
  }
  /** A whole day has a date and no time, as with Google. */
  const when = (v: unknown, day: boolean, z: string): string => (day ? text(within(v).dateTime).slice(0, 10) : isoIn(msOf(v), z))
  const mine = async (w: GraphWho): Promise<string> => (await g.account(w, PART))?.toLowerCase() ?? ''
  const guestsOf = (e: Raw, me: string): string[] => records(e.attendees).map(addressOf).filter((a) => a !== '' && a.toLowerCase() !== me && a.toLowerCase() !== addressOf(e.organizer).toLowerCase())
  const nowOf = (e: Raw, z: string, me: string): EventNow => ({
    title: text(e.subject) || UNTITLED, start: when(e.start, e.isAllDay === true, z), end: when(e.end, e.isAllDay === true, z), guests: guestsOf(e, me), cancelled: e.isCancelled === true,
    place: text(within(e.location).displayName), notes: text(within(e.body).content).replace(/\r\n?/g, '\n').trim(), more: (e.recurrence ?? null) !== null || !['', 'singleInstance'].includes(text(e.type)) || e.hasAttachments === true, keptBy: 'Outlook',
  })
  const zoned = async (w: GraphWho): Promise<string> => goodZone(await zone(w))
  const view = async (w: GraphWho, a: { from: string; to: string }, most: number): Promise<{ value: Raw[]; more: boolean }> =>
    g.pages(w, PART, { path: '/me/calendarView', query: { startDateTime: new Date(a.from).toISOString(), endDateTime: new Date(a.to).toISOString(), $select: FIELDS, $orderby: 'start/dateTime', $top: '100' }, headers: HEADERS }, most)
  const raw = async (w: GraphWho, id: string): Promise<Raw> => (await ask(w, { path: `/me/events/${seg(id)}`, query: { $select: FIELDS } })).body
  /** Only who made a meeting can move it or call it off for everybody: learn.microsoft.com/graph/api/event-cancel */
  const own = async (w: GraphWho, id: string): Promise<Raw> => {
    const e = await raw(w, id).catch((x: unknown) => { throw x instanceof NotDoneError ? x : new NotDoneError('microsoft-not-answering') })
    if (e.isOrganizer === false) throw new NotDoneError('not-the-organizer')
    return e
  }

  return {
    zone,
    list: async (w: GraphWho, a: { from: string; to: string; words: string | null }): ReturnType<GoogleDoor['calendar']['list']> => {
      const [z, r] = await Promise.all([zoned(w), view(w, a, a.words ? 500 : LIST_MAX.events)])
      const low = a.words?.trim().toLowerCase() ?? ''
      const fits = (e: Raw): boolean => low === '' || [text(e.subject), text(within(e.location).displayName), text(within(e.body).content), ...records(e.attendees).flatMap((x) => [addressOf(x), text(within(x.emailAddress).name)])].some((t) => t.toLowerCase().includes(low))
      return r.value.filter((e) => e.isCancelled !== true && fits(e)).slice(0, LIST_MAX.events).map((e) => ({
        id: text(e.id), title: text(e.subject) || UNTITLED, start: when(e.start, e.isAllDay === true, z), end: when(e.end, e.isAllDay === true, z), location: text(within(e.location).displayName) || null, description: text(within(e.body).content).slice(0, 200) || null,
        attendees: records(e.attendees).map((x) => ({ email: addressOf(x), name: text(within(x.emailAddress).name) || null, status: text(within(x.status).response) })),
        meetLink: text(within(e.onlineMeeting).joinUrl) || null, eventUrl: text(e.webLink) || null, isAllDay: e.isAllDay === true, madeBy: text(e.transactionId) || null,
      }))
    },
    /** learn.microsoft.com/graph/api/calendar-getschedule. Our own times come from the calendar itself. */
    busy: async (w: GraphWho, a: { from: string; to: string; people: string[] }): Promise<{ busy: Busy[]; unseen: string[] }> => {
      const taken = (s: string): boolean => !['free', 'workingelsewhere'].includes(s.toLowerCase())
      const iso = (ms: number): string => new Date(ms).toISOString()
      const [z, own] = await Promise.all([zoned(w), view(w, a, 1000)])
      if (own.more) throw new NotDoneError('too-many-events: ask for fewer days')
      const day = (v: unknown): number => atIn(text(within(v).dateTime).slice(0, 10), '00:00', z)
      const busy = own.value.filter((e) => e.isCancelled !== true && taken(text(e.showAs))).map((e) => (e.isAllDay === true ? { start: iso(day(e.start)), end: iso(day(e.end)) } : { start: iso(msOf(e.start)), end: iso(msOf(e.end)) }))
      if (a.people.length === 0) return { busy, unseen: [] }
      const r = await ask(w, { method: 'POST', path: '/me/calendar/getSchedule', onlyAsks: true, body: { schedules: a.people, startTime: utc(a.from), endTime: utc(a.to), availabilityViewInterval: 30 } })
      const all = records(r.body.value)
      const seen = (p: string): Raw | undefined => all.find((s) => text(s.scheduleId).toLowerCase() === p.toLowerCase() && (s.error ?? null) === null && Array.isArray(s.scheduleItems))
      return {
        busy: [...busy, ...a.people.flatMap((p) => records(seen(p)?.scheduleItems)).filter((s) => taken(text(s.status))).map((s) => ({ start: iso(msOf(s.start)), end: iso(msOf(s.end)) }))],
        unseen: a.people.filter((p) => !seen(p)),
      }
    },
    get: async (w: GraphWho, id: string): Promise<EventNow> => { const [z, me, e] = await Promise.all([zoned(w), mine(w), raw(w, id)]); return nowOf(e, z, me) },
    /** `mark` is given along, so that the same wish makes one event only and is found again exactly. */
    create: async (w: GraphWho, a: EventIn, mark: string): ReturnType<GoogleDoor['calendar']['create']> => {
      const z = await zoned(w).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('microsoft-not-answering') })
      const { body: e } = await ask(w, { method: 'POST', path: '/me/events', body: {
        subject: a.title, start: utc(a.start), end: utc(a.end), body: { contentType: 'text', content: a.notes }, location: { displayName: a.place }, transactionId: mark,
        attendees: a.guests.map((address) => ({ emailAddress: { address }, type: 'required' })), ...(a.video ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
      } })
      return { id: text(e.id), title: text(e.subject) || a.title, start: when(e.start, false, z), end: when(e.end, false, z), meetLink: text(within(e.onlineMeeting).joinUrl) || null, eventUrl: text(e.webLink) || null, attendees: a.guests }
    },
    /** The guests are told by Outlook itself: learn.microsoft.com/graph/api/event-update */
    move: async (w: GraphWho, a: { id: string; start: string; end: string }): Promise<{ title: string; start: string; end: string }> => {
      await own(w, a.id)
      const z = await zoned(w).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('microsoft-not-answering') })
      const { body: e } = await ask(w, { method: 'PATCH', path: `/me/events/${seg(a.id)}`, body: { start: utc(a.start), end: utc(a.end) } })
      return { title: text(e.subject), start: when(e.start, false, z), end: when(e.end, false, z) }
    },
    cancel: async (w: GraphWho, id: string): ReturnType<GoogleDoor['calendar']['cancel']> => {
      const e = await own(w, id)
      if (records(e.attendees).length > 0) await ask(w, { method: 'POST', path: `/me/events/${seg(id)}/cancel`, body: {} })
      else await ask(w, { method: 'DELETE', path: `/me/events/${seg(id)}` })
      return { cancelled: true, eventId: id }
    },
  }
}
export type OutlookCalendar = ReturnType<typeof outlookCalendar>
