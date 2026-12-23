/** An event as Google keeps it, with what is needed to see whether somebody changed it since. */
export interface RawEvent {
  summary?: string | null; description?: string | null; location?: string | null; status?: string | null; recurrence?: string[] | null
  start?: { dateTime?: string | null; date?: string | null } | null
  end?: { dateTime?: string | null; date?: string | null } | null
  attendees?: ReadonlyArray<{ email?: string | null; self?: boolean | null }> | null
  attachments?: readonly unknown[] | null
}
export interface EventNow { title: string; start: string; end: string; guests: string[]; cancelled: boolean; place: string; notes: string; /** It repeats or holds files: more than Forge ever puts there. */ more: boolean }

export function eventNow(e: RawEvent): EventNow {
  return {
    title: e.summary ?? '(untitled)', start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '',
    guests: (e.attendees ?? []).flatMap((x) => (x.email && !x.self ? [x.email] : [])), cancelled: e.status === 'cancelled',
    place: e.location ?? '', notes: e.description ?? '', more: (e.recurrence ?? []).length > 0 || (e.attachments ?? []).length > 0,
  }
}
