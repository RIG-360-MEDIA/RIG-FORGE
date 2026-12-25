/**
 * Calendar and mail, read live at Google as the one person who asks, with the
 * sign-in the app already holds. Nothing is changed, in a team chat nothing is
 * read at all, and the lines are shown but not kept in the chat history.
 */
import { isUserGcalConnected, listEvents } from '@/lib/assistant/tools/gcal'
import { isUserGmailEnabled, searchMessages } from '@/lib/assistant/tools/gmail'

import { PERIOD_WORDS, periodOf, type Period } from './period'
import type { Viewer } from './rights'
import { MOST_ROWS, nothing, type Facts } from './types'

export interface Google {
  calendarOn: (userId: string) => Promise<boolean>
  events: (userId: string, range: { timeMin: string; timeMax: string }) => Promise<Array<{ title: string; start: string | null; location: string | null }>>
  mailOn: (userId: string) => Promise<boolean>
  messages: (userId: string, query: string) => Promise<Array<{ from: string | null; subject: string | null; date: string | null }>>
}

export const realGoogle: Google = {
  calendarOn: isUserGcalConnected,
  events: (userId, range) => listEvents(userId, { ...range, limit: MOST_ROWS }),
  mailOn: isUserGmailEnabled,
  messages: async (userId, query) => (await searchMessages(userId, { query, limit: MOST_ROWS })).messages,
}

const PAGE = '/dashboard/assistant'
const PRIVATE = 'I read your calendar and mail only when you ask me privately.'
const connect = (what: string): string => `Your Google ${what} is not connected in Forge. Connect Google in Forge, then ask again.`
const WHEN = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })

const clean = (text: string | null, most: number): string => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, most)

function whenOf(start: string | null): string {
  const at = new Date(start ?? '')
  if (Number.isNaN(at.getTime())) return 'no time'
  return start!.length === 10 ? DAY.format(at) : WHEN.format(at)
}

export async function calendar(viewer: Viewer, args: { due?: Period }, now: Date, google: Google): Promise<Facts> {
  if (!viewer.alone) return nothing('calendar', PRIVATE)
  if (!(await google.calendarOn(viewer.asker.id))) return nothing('calendar', connect('Calendar'))
  const { gte, lt } = args.due ? periodOf(args.due, now) : { gte: now, lt: new Date(now.getTime() + 7 * 24 * 60 * 60_000) }
  const events = await google.events(viewer.asker.id, { timeMin: gte.toISOString(), timeMax: lt.toISOString() })
  const span = args.due ? PERIOD_WORDS[args.due] : 'in the next 7 days'
  return {
    from: 'calendar',
    title: events.length >= MOST_ROWS ? `At least ${MOST_ROWS} events ${span}:` : `${events.length} ${events.length === 1 ? 'event' : 'events'} in your calendar ${span}.`,
    total: events.length,
    rows: events.map((e) => ({ text: `${whenOf(e.start)}: ${clean(e.title, 120)}${e.location ? ` (${clean(e.location, 80)})` : ''}`, link: PAGE })),
  }
}

export async function mail(viewer: Viewer, args: { status?: 'UNREAD'; unknown: string[] }, google: Google): Promise<Facts> {
  if (!viewer.alone) return nothing('mail', PRIVATE)
  if (!(await google.mailOn(viewer.asker.id))) return nothing('mail', connect('mail'))
  // A name the person wrote narrows to the sender; only letters and figures go into the search.
  const names = args.unknown.map((word) => word.replace(/[^\p{L}\p{M}\p{N}@.-]/gu, '')).filter(Boolean).slice(0, 3)
  const query = ['in:inbox', args.status === 'UNREAD' ? 'is:unread' : '', ...names.map((n) => `from:${n}`)].filter(Boolean).join(' ')
  const found = await google.messages(viewer.asker.id, query)
  const kind = args.status === 'UNREAD' ? 'unread email' : 'email'
  const from = names.length ? ` from "${names.join(' ')}"` : ''
  return {
    from: 'mail',
    // Google is asked for the newest ones only, so no count of the whole box is claimed.
    title: found.length ? `The newest ${found.length} ${kind}${found.length === 1 ? '' : 's'}${from} in your inbox:` : `I saw no ${kind}${from} among the newest in your inbox.`,
    total: found.length,
    rows: found.map((m) => ({ text: `${clean(m.from, 60)}: ${clean(m.subject, 120) || '(no subject)'}${m.date ? ` (${whenOf(m.date)})` : ''}`, link: PAGE })),
  }
}
