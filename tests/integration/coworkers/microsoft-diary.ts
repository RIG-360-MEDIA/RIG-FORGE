// The calendars of the pretend Microsoft, as learn.microsoft.com describes them.
import { GRAPH, no, type Answer, type Asked, type PretendMicrosoft } from './microsoft-world'

type Data = Record<string, any>
export interface Entry { id: string; account: string; data: Data }
const ms = (v: Data): number => Date.parse(`${String(v.dateTime).slice(0, 19)}Z`)
const stamp = (at: number): Data => ({ dateTime: `${new Date(at).toISOString().slice(0, 19)}.0000000`, timeZone: 'UTC' })

export class PretendDiary {
  readonly entries = new Map<string, Entry>()
  readonly zones: Record<string, string> = {}
  /** Whose free and busy times nobody may see. */
  readonly hidden = new Set<string>()
  /** Everything Outlook told a guest. The tests judge this. */
  readonly told: Array<{ what: 'invited' | 'moved' | 'cancelled'; to: string[]; title: string }> = []
  pageSize = 100
  private n = 0
  constructor(world: PretendMicrosoft) { world.parts.push((r, account) => this.reply(r, account)) }
  add(account: string, e: { title: string; start: string; end: string; guests?: string[]; by?: string; allDay?: boolean; showAs?: string; notes?: string; more?: boolean }): string {
    const id = `AAMkEvent${++this.n}${'y'.repeat(90)}=`
    this.entries.set(id, { id, account, data: { subject: e.title, start: stamp(Date.parse(e.start)), end: stamp(Date.parse(e.end)), isAllDay: e.allDay === true, isCancelled: false, isOrganizer: !e.by, organizer: { emailAddress: { address: e.by ?? account } }, location: { displayName: '' }, body: { contentType: 'text', content: e.notes ?? '' }, attendees: this.guests(e.guests ?? []), recurrence: null, type: e.more ? 'occurrence' : 'singleInstance', hasAttachments: false, showAs: e.showAs ?? 'busy', transactionId: null, webLink: 'https://outlook.office365.com/event', onlineMeeting: null } })
    return id
  }
  private guests(all: string[]): Data[] { return all.map((address) => ({ type: 'required', status: { response: 'none' }, emailAddress: { name: address, address } })) }
  private tell(e: Entry, what: 'invited' | 'moved' | 'cancelled'): void { const to = e.data.attendees.map((a: Data) => a.emailAddress.address); if (to.length > 0) this.told.push({ what, to, title: e.data.subject }) }

  private reply(r: Asked, account: string): Answer | null {
    const p = r.path.replace('/v1.0', '')
    if (p === '/me/mailboxSettings') return { status: 200, body: { timeZone: this.zones[account] ?? 'India Standard Time' } }
    // Without this header the times would come in the zone each event was made in.
    if (/^\/me\/(events|calendar)/.test(p) && !/outlook\.timezone="UTC"/.test(r.headers.prefer ?? '')) throw new Error('the times were not asked for in one zone')
    const show = (e: Entry): Data => ({ id: e.id, ...e.data })
    if (p === '/me/calendarView') {
      const q = r.url.searchParams
      const [from, to] = [Date.parse(q.get('startDateTime') ?? ''), Date.parse(q.get('endDateTime') ?? '')]
      if (!Number.isFinite(from) || !Number.isFinite(to)) return no(400, 'ErrorInvalidParameter')
      const all = [...this.entries.values()].filter((e) => e.account === account && ms(e.data.start) < to && ms(e.data.end) > from).sort((a, b) => ms(a.data.start) - ms(b.data.start))
      const [size, skip] = [Math.min(Number(q.get('$top') ?? 10), this.pageSize), Number(q.get('$skip') ?? 0)]
      const next = new URL(r.url)
      next.searchParams.set('$skip', String(skip + size))
      return { status: 200, body: { value: all.slice(skip, skip + size).map(show), ...(all.length > skip + size ? { '@odata.nextLink': `${GRAPH}${next.pathname}${next.search}` } : {}) } }
    }
    if (p === '/me/calendar/getSchedule') {
      const b = r.json() as Data
      const [from, to] = [ms(b.startTime), ms(b.endTime)]
      return { status: 200, body: { value: b.schedules.map((who: string) => (this.hidden.has(who) || !who.endsWith('@studio.example') ? { scheduleId: who, scheduleItems: [], error: { message: 'not to be seen', responseCode: 'ErrorMailRecipientNotFound' } } : { scheduleId: who, availabilityView: '0', scheduleItems: [...this.entries.values()].filter((e) => e.account === who && ms(e.data.start) < to && ms(e.data.end) > from).map((e) => ({ status: e.data.showAs, start: e.data.start, end: e.data.end })) })) } }
    }
    if (p === '/me/events' && r.method === 'POST') {
      const b = r.json() as Data
      // The same number of the same program makes one event: learn.microsoft.com/graph/api/resources/event
      const twin = [...this.entries.values()].find((e) => e.account === account && b.transactionId && e.data.transactionId === b.transactionId)
      if (twin) return { status: 201, body: show(twin) }
      const id = this.add(account, { title: b.subject, start: `${b.start.dateTime}Z`, end: `${b.end.dateTime}Z`, guests: (b.attendees ?? []).map((a: Data) => a.emailAddress.address), notes: b.body?.content })
      const e = this.entries.get(id)!
      Object.assign(e.data, { transactionId: b.transactionId ?? null, location: b.location ?? { displayName: '' }, onlineMeeting: b.isOnlineMeeting ? { joinUrl: 'https://teams.microsoft.com/l/meetup-join/1' } : null })
      this.tell(e, 'invited')
      return { status: 201, body: show(e) }
    }
    const m = /^\/me\/events\/([^/]+)(\/cancel)?$/.exec(p)
    if (!m) return null
    const e = this.entries.get(m[1]!)
    if (!e || e.account !== account) return no(404, 'ErrorItemNotFound')
    if (m[2]) { if (!e.data.isOrganizer) return no(400, 'ErrorInvalidRequest'); this.tell(e, 'cancelled'); this.entries.delete(e.id); return { status: 202 } }
    if (r.method === 'DELETE') { this.entries.delete(e.id); return { status: 204 } }
    if (r.method === 'PATCH') { Object.assign(e.data, r.json()); this.tell(e, 'moved') }
    return { status: 200, body: show(e) }
  }
}
