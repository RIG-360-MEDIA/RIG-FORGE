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

import type { FolderSeen } from './drive-folder'
import { eventNow, eventSeen, type EventSeen, type FileSeen } from './google-event'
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
    /** Events of this span. With `since` only those made, changed or cancelled after it, the oldest change first. */
    seen: (w: GoogleWho, a: { from: string; to: string; since: string | null }) => use(w, 'calendar', async (): Promise<{ events: EventSeen[]; more: boolean }> => {
      const r = await (await calendar(w)).events.list({ calendarId: 'primary', timeMin: a.from, timeMax: a.to, singleEvents: true, maxResults: 1000, ...(a.since ? { updatedMin: a.since, showDeleted: true, orderBy: 'updated' } : { orderBy: 'startTime' }) })
      return { events: (r.data.items ?? []).map(eventSeen), more: Boolean(r.data.nextPageToken) }
    }),
    get: (w: GoogleWho, id: string) => use(w, 'calendar', async () => {
      return eventNow((await (await calendar(w)).events.get({ calendarId: 'primary', eventId: id })).data)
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
    /** Files made or put there after `since`, the oldest first, with the name of the folder each lies in. */
    fresh: (w: GoogleWho, since: string) => use(w, 'drive', async (): Promise<{ files: FileSeen[]; more: boolean }> => {
      const api = google.drive({ version: 'v3', auth: await getAuthorizedClient(w.userId) })
      const r = await api.files.list({
        q: `createdTime > '${new Date(since).toISOString()}' and trashed = false and mimeType != 'application/vnd.google-apps.folder'`, orderBy: 'createdTime', pageSize: 100, supportsAllDrives: true, includeItemsFromAllDrives: true,
        fields: 'nextPageToken, files(id, name, createdTime, parents, ownedByMe, owners(displayName, emailAddress))',
      })
      const files = r.data.files ?? []
      const names = new Map<string, string | null>()
      // A folder whose name cannot be read is shown without one.
      for (const p of [...new Set(files.flatMap((f) => f.parents ?? []))].slice(0, 20)) names.set(p, await api.files.get({ fileId: p, fields: 'name', supportsAllDrives: true }).then((x) => x.data.name ?? null, () => null))
      return { files: files.map((f) => ({ id: f.id ?? '', name: f.name ?? '(no name)', at: f.createdTime ?? '', folder: names.get(f.parents?.[0] ?? '') ?? null, folderId: f.parents?.[0] ?? null, by: f.owners?.[0]?.displayName ?? null, owner: f.owners?.[0]?.emailAddress ?? null, mine: f.ownedByMe === true })), more: Boolean(r.data.nextPageToken) }
    }),
    /** Folders with this name, or the one with this number, each with its owner. */
    folders: (w: GoogleWho, a: { name: string } | { id: string }) => use(w, 'drive', async (): Promise<FolderSeen[]> => {
      const api = google.drive({ version: 'v3', auth: await getAuthorizedClient(w.userId) })
      const [one, kind] = ['id, name, mimeType, trashed, ownedByMe, owners(emailAddress)', 'application/vnd.google-apps.folder']
      const found = 'id' in a
        ? await api.files.get({ fileId: a.id, fields: one, supportsAllDrives: true }).then((r) => [r.data], (e: unknown) => { if (Number((e as { code?: unknown } | null)?.code) === 404) return []; throw e })
        : (await api.files.list({ q: `name = '${a.name.replace(/[\\']/g, '\\$&')}' and mimeType = '${kind}' and trashed = false`, pageSize: 50, supportsAllDrives: true, includeItemsFromAllDrives: true, fields: `files(${one})` })).data.files ?? []
      return found.filter((f) => f.mimeType === kind && !f.trashed).map((f) => ({ id: f.id ?? '', name: f.name ?? '', owner: f.owners?.[0]?.emailAddress ?? null, mine: f.ownedByMe === true }))
    }),
    read: (w: GoogleWho, id: string) => use(w, 'drive', () => drive.getFile(w.userId, { fileId: id })),
    folder: (w: GoogleWho, a: { name: string; parent: string | null }) => use(w, 'drive', () => drive.createFolder(w.userId, { name: a.name, parentFolderId: a.parent ?? undefined })),
    doc: (w: GoogleWho, a: { name: string; text: string; parent: string | null }) => use(w, 'drive', () => drive.createDoc(w.userId, { name: a.name, content: a.text, format: 'gdoc', parentFolderId: a.parent ?? undefined })),
  },
})
/** The two at the end are only there when Forge can also reach Microsoft (two-accounts.ts). */
export type GoogleDoor = ReturnType<typeof makeGoogleDoor> & {
  /** Is this part of the person's at Outlook? */
  outlook?: (w: GoogleWho, part: 'mail' | 'calendar') => Promise<boolean>
  /** Which account this part goes through, for the card. Only there when there can be more than one. */
  account?: (w: GoogleWho, part: 'mail' | 'calendar') => Promise<string>
  /** May this person's whole emails be read and searched? */
  wholeMail?: (w: GoogleWho) => Promise<boolean>
}
