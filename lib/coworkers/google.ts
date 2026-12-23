/**
 * The person's own Google account: email, calendar, contacts and Drive, through the connection they made in Forge.
 * What Google lets Forge see today: the sender, subject and short preview of an email. Full emails, drafts and labels
 * work only where the owner turned them on (`wholeMail`) and Google gave the wider permission.
 */
import { google } from 'googleapis'

import * as gcal from '@/lib/assistant/tools/gcal'
import * as contacts from '@/lib/assistant/tools/gcontacts'
import * as drive from '@/lib/assistant/tools/gdrive'
import * as gmail from '@/lib/assistant/tools/gmail'
import { getAuthorizedClient } from '@/lib/google/oauth'
import { runWithOrg } from '@/lib/tenant-context'

import { mailDoor, plainFault, SENT_WORDS, type Found } from './google-mail'
import { LIST_MAX } from './look-back'
import { NotDoneError } from './tools'

export interface GoogleWho { orgId: string; userId: string }
export interface Busy { start: string; end: string }
export interface EventIn { title: string; start: string; end: string; place: string; notes: string; guests: string[]; video: boolean }

const enabled = { mail: gmail.isUserGmailEnabled, calendar: gcal.isUserGcalConnected, contacts: contacts.isUserContactsEnabled, drive: drive.isUserDriveEnabled }

/** Inside the person's firm, only if they connected this part. A clear no from Google is a no; a lost line is "not sure". */
function use<T>(who: GoogleWho, part: keyof typeof enabled, fn: () => Promise<T>): Promise<T> {
  return runWithOrg(who.orgId, async () => {
    if (!(await enabled[part](who.userId))) throw new NotDoneError(`google-${part}-not-connected`)
    try { return await fn() } catch (e) { throw plainFault(e) }
  })
}
const calendar = async (who: GoogleWho) => google.calendar({ version: 'v3', auth: await getAuthorizedClient(who.userId) })

function mail(whole: boolean) {
  const door = mailDoor((w, fn) => use(w, 'mail', async () => fn(google.gmail({ version: 'v1', auth: await getAuthorizedClient(w.userId) }))), whole)
  /** Without the wider permission Google does not search: Forge looks through the newest ones itself. */
  const plainly = async (w: GoogleWho, words: string): Promise<Found> => {
    const r = await use(w, 'mail', () => gmail.searchMessages(w.userId, { query: words, limit: LIST_MAX.mail }))
    return { matches: r.matches, more: false, messages: r.messages.map((m) => ({ ...m, threadId: m.threadId ?? m.id, snippet: m.snippet ?? '', cc: null, mark: null })) }
  }
  return {
    ...door,
    search: async (w: GoogleWho, words: string): Promise<Found> => {
      if (words === SENT_WORDS) return door.sent(w)
      if (whole) try { return await door.search(w, words) } catch (e) { if (!(e instanceof NotDoneError && e.message === 'google-does-not-allow-this')) throw e }
      return plainly(w, words)
    },
  }
}

export const makeGoogleDoor = (o: { wholeMail: boolean }) => ({
  mail: mail(o.wholeMail),
  calendar: {
    /** The time zone the person set in Google. */
    zone: (w: GoogleWho) => use(w, 'calendar', async () => (await (await calendar(w)).events.list({ calendarId: 'primary', maxResults: 1, fields: 'timeZone' })).data.timeZone ?? ''),
    list: (w: GoogleWho, a: { from: string; to: string; words: string | null }) => use(w, 'calendar', () => gcal.listEvents(w.userId, { timeMin: a.from, timeMax: a.to, query: a.words ?? undefined, limit: LIST_MAX.events })),
    /** Busy times, and whose calendar could not be seen: that is not the same as free. */
    busy: (w: GoogleWho, a: { from: string; to: string; people: string[] }) => use(w, 'calendar', async () => {
      const r = await (await calendar(w)).freebusy.query({ requestBody: { timeMin: a.from, timeMax: a.to, items: ['primary', ...a.people].map((id) => ({ id })) } })
      const all = Object.entries(r.data.calendars ?? {})
      return { busy: all.flatMap(([, c]) => (c.busy ?? []).flatMap((b) => (b.start && b.end ? [{ start: b.start, end: b.end }] : []))), unseen: a.people.filter((p) => { const c = all.find(([k]) => k.toLowerCase() === p.toLowerCase())?.[1]; return !c || (c.errors ?? []).length > 0 }) }
    }),
    get: (w: GoogleWho, id: string) => use(w, 'calendar', async () => {
      const e = (await (await calendar(w)).events.get({ calendarId: 'primary', eventId: id })).data
      return { title: e.summary ?? '(untitled)', start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '', guests: (e.attendees ?? []).flatMap((x) => (x.email && !x.self ? [x.email] : [])), cancelled: e.status === 'cancelled' }
    }),
    create: (w: GoogleWho, a: EventIn) => use(w, 'calendar', () => gcal.createEvent(w.userId, { title: a.title, start: a.start, end: a.end, attendees: a.guests, description: a.notes || undefined, location: a.place || undefined, withMeetLink: a.video })),
    move: (w: GoogleWho, a: { id: string; start: string; end: string }) => use(w, 'calendar', async () => {
      const e = (await (await calendar(w)).events.patch({ calendarId: 'primary', eventId: a.id, sendUpdates: 'all', requestBody: { start: { dateTime: a.start }, end: { dateTime: a.end } } })).data
      return { title: e.summary ?? '', start: e.start?.dateTime ?? '', end: e.end?.dateTime ?? '' }
    }),
    cancel: (w: GoogleWho, id: string) => use(w, 'calendar', () => gcal.cancelEvent(w.userId, { eventId: id })),
  },
  contacts: { search: (w: GoogleWho, words: string) => use(w, 'contacts', () => contacts.searchContacts(w.userId, words, 20)) },
  drive: {
    search: (w: GoogleWho, words: string) => use(w, 'drive', () => drive.searchDrive(w.userId, { query: words, limit: LIST_MAX.drive })),
    list: (w: GoogleWho, folder: string) => use(w, 'drive', () => drive.listFolder(w.userId, { folderId: folder } as drive.ListFolderArgs)),
    read: (w: GoogleWho, id: string) => use(w, 'drive', () => drive.getFile(w.userId, { fileId: id })),
    folder: (w: GoogleWho, a: { name: string; parent: string | null }) => use(w, 'drive', () => drive.createFolder(w.userId, { name: a.name, parentFolderId: a.parent ?? undefined })),
    doc: (w: GoogleWho, a: { name: string; text: string; parent: string | null }) => use(w, 'drive', () => drive.createDoc(w.userId, { name: a.name, content: a.text, format: 'gdoc', parentFolderId: a.parent ?? undefined })),
  },
})
export type GoogleDoor = ReturnType<typeof makeGoogleDoor>
