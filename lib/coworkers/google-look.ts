/**
 * The server looks into a person's Google calendar and Drive by itself, but only while a job of theirs waits for something
 * there: an event made, moved or cancelled, or a new file. What changed is written down once, as plain lines; which job gets
 * it, and that each gets it once, is the matter of happenings.ts. No model is asked and nothing is changed at Google.
 */
import type { CoworkerDb, Query } from './db'
import { firmPeople } from './drive-folder'
import type { EventSeen, FileSeen } from './google-event'
import { inTime } from './in-time'
import { noHidden } from './letters'
import { offFor } from './mail-look'
import type { Person } from './passkeys'
import { cutText } from './record'
import { NotDoneError } from './tools'
import { dayInWords, INDIA, inZone } from './zones'

export type GoogleKind = 'event' | 'drive-file'
export const GOOGLE_KINDS: readonly GoogleKind[] = ['event', 'drive-file']
export const TOOL_OF: Readonly<Record<GoogleKind, 'calendar' | 'drive'>> = { event: 'calendar', 'drive-file': 'drive' }
/** The two questions to Google this needs. */
export interface GoogleEyes {
  calendar: { seen: (w: Person, a: { from: string; to: string; since: string | null }) => Promise<{ events: EventSeen[]; more: boolean }> }
  drive: { fresh: (w: Person, since: string) => Promise<{ files: FileSeen[]; more: boolean }> }
}
export interface GoogleLookConfig { db: CoworkerDb; google: GoogleEyes; stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>; now?: () => number; onError?: (part: string, e: unknown) => void; mayWork?: () => Promise<boolean>; longestMs?: number }

const MINUTE = 60_000
const DAY = 86_400_000
const EVERY_MS = 5 * MINUTE
/** After "not connected" or "not allowed": trying again soon changes nothing. */
const LATER_MS = 60 * MINUTE
const LONGEST_MS = 60_000
/** Google may list a change some seconds late, so each look goes back a little. The same change twice is one row. */
const OVERLAP_MS = 2 * MINUTE
/** Google forgets older changes. */
const FARTHEST_MS = 20 * DAY
const AHEAD_MS = 180 * DAY
const MOST_KNOWN = 2000
const KEPT_DAYS = 30

type Known = Record<string, string>
interface Row { eventsTo: Date | null; filesTo: Date | null; events: Known | null }
interface News { key: string; kind: GoogleKind; ref: string; line: string; place: string | null; placeId: string | null; /** Made by, or an invitation of, somebody outside the firm. */ outside: boolean; at: string }

const WAITS = `(SELECT "organizationId","userId","onlyIf" AS "kind",GREATEST("createdAt","freshFrom") AS "since" FROM "CoworkerSchedule" WHERE "status" = 'on' AND "onlyIf" IN ('event','drive-file')
  UNION ALL SELECT "organizationId","userId","on",GREATEST("createdAt","freshFrom") FROM "CoworkerAgain" WHERE "status" = 'open' AND "on" IN ('event','drive-file'))`

const clean = (s: string, most: number): string => cutText(noHidden(s).replace(/\s+/g, ' ').replace(/"/g, "'").trim(), most)
const when = (start: string, end: string): string => {
  if (!start.includes('T')) return start === '' ? 'day not known' : `${dayInWords(start.slice(0, 10))}, all day`
  const [a, b] = [inZone(Date.parse(start), INDIA), end.includes('T') ? inZone(Date.parse(end), INDIA) : null]
  return `${dayInWords(a.date)}, ${a.time}${b ? ` to ${b.time}` : ''}`
}
/** Of a cancelled event Google often no longer says who had invited, so an invitation from outside keeps this mark. */
const OUTSIDE = '~'
const span = (e: EventSeen, outside: boolean): string => `${outside ? OUTSIDE : ''}${e.start}|${e.end}|${clean(e.title, 120)}`
const times = (s: string): [string, string] => { const [a = '', b = ''] = s.split('|'); return [a.replace(OUTSIDE, ''), b] }
export type IsOutside = (by: EventSeen['by']) => boolean
/** Not known is outside. */
const outsideOf = (people: ReadonlySet<string>): IsOutside => (by) => !by || (!by.me && !people.has(by.address.toLowerCase()))
const titleOf = (s: string): string => s.split('|').slice(2).join('|')
const over = (e: string, now: number): boolean => Date.parse(times(e)[1]) < now

/** What changed, compared with what was known. An answer to an invitation or a new note changes no time: that is no news. */
export function eventNews(changes: readonly EventSeen[], known: Known, since: number, isOutside: IsOutside): { news: News[]; known: Known } {
  const next: Known = { ...known }
  const news = new Map<string, News>()
  for (const e of changes) {
    if (e.id === '' || !Number.isFinite(Date.parse(e.updated))) continue
    const was = next[e.id]
    const outside = e.by === null && was !== undefined ? was.startsWith(OUTSIDE) : isOutside(e.by)
    const say = (what: string): void => {
      const key = `event:${e.series ?? e.id}:${e.updated}`
      if (!news.has(key)) news.set(key, { key, kind: 'event', ref: e.series ?? e.id, line: what, place: null, placeId: null, outside, at: e.updated })
    }
    // Of a cancelled event Google often keeps the number only.
    const title = `"${e.cancelled && was !== undefined ? titleOf(was) : clean(e.title, 120)}"`
    const made = Date.parse(e.created) >= since
    if (e.cancelled) {
      delete next[e.id]
      // Made and cancelled between two looks: nobody saw it, so nothing happened.
      if (was !== undefined || !made) say(`Cancelled in the calendar: ${title}, it was on ${when(...(was === undefined ? [e.start, e.end] as [string, string] : times(was)))}`)
      continue
    }
    next[e.id] = span(e, outside)
    if (was === undefined) say(`New in the calendar: ${title}, ${when(e.start, e.end)}${e.series ? ', and it repeats' : ''}`)
    else if (times(was).join() !== times(span(e, outside)).join()) say(`Moved in the calendar: ${title}, from ${when(...times(was))} to ${when(e.start, e.end)}`)
  }
  return { news: [...news.values()], known: next }
}

export class GoogleLook {
  private readonly now: () => number
  private stopping: (() => void) | null = null
  private stopped = false
  constructor(private readonly cfg: GoogleLookConfig) { this.now = cfg.now ?? Date.now }

  stop(): void { this.stopped = true; this.stopping?.() }
  /** Its own round, next to the workers: a slow Google never holds up a job. */
  async keepGoing(idleMs = 30_000): Promise<void> {
    while (!this.stopped) {
      try { if (!this.cfg.mayWork || (await this.cfg.mayWork())) await this.look() } catch (e) { this.cfg.onError?.('calendar and Drive', e) }
      if (!this.stopped) await new Promise<void>((r) => { const t = setTimeout(r, idleMs); this.stopping = () => { clearTimeout(t); r() } })
    }
  }

  /** Everybody whose turn it is. Two workers at once never take the same person. */
  async look(): Promise<number> {
    let n = 0
    for (; n < 500; n++) {
      const turn = await this.next()
      if (!turn) break
      if (turn.mine) await this.one(turn.who, turn.kinds, turn.since)
    }
    return n
  }

  /** The next look is noted before this one begins, so a crash in between costs one round and no more. */
  private async next(): Promise<{ who: Person; kinds: GoogleKind[]; since: Date; mine: boolean } | null> {
    const now = this.now()
    return this.cfg.db.tx(async (q) => {
      const [w] = await q<{ o: string; u: string; kinds: GoogleKind[]; since: Date }>(
        `SELECT w."organizationId" AS "o", w."userId" AS "u", array_agg(DISTINCT w."kind") AS "kinds", min(w."since") AS "since" FROM ${WAITS} w
         LEFT JOIN "CoworkerGoogleLook" l ON l."organizationId" = w."organizationId" AND l."userId" = w."userId" WHERE l."lookAt" IS NULL OR l."lookAt" <= $1::timestamptz GROUP BY 1, 2 ORDER BY min(l."lookAt") NULLS FIRST, 1, 2 LIMIT 1`, new Date(now).toISOString())
      if (!w) return null
      const took = await q(
        `INSERT INTO "CoworkerGoogleLook" AS l ("organizationId","userId","lookAt") VALUES ($1,$2,$3::timestamptz) ON CONFLICT ("organizationId","userId") DO UPDATE SET "lookAt" = $3::timestamptz WHERE l."lookAt" <= $4::timestamptz RETURNING 1 AS x`,
        w.o, w.u, new Date(now + EVERY_MS).toISOString(), new Date(now).toISOString())
      return { who: { orgId: w.o, userId: w.u }, kinds: w.kinds, since: w.since, mine: took.length === 1 }
    })
  }

  private async one(who: Person, kinds: readonly GoogleKind[], since: Date): Promise<void> {
    const off = await this.cfg.db.tx(async (q) => ((await this.cfg.stillHere(q, who.orgId, who.userId)) ? { calendar: (await offFor(q, who, 'calendar'))('calendar'), drive: (await offFor(q, who, 'drive'))('drive') } : null))
    if (!off) return this.wait(who, LATER_MS, 'person-left')
    let trouble: string | null = null
    for (const kind of kinds) {
      const closed = off[TOOL_OF[kind]]
      if (closed) { trouble = closed; continue }
      try {
        await inTime(kind === 'event' ? this.events(who, since) : this.files(who, since), this.cfg.longestMs ?? LONGEST_MS, 'looking into Google took too long')
      } catch (e) {
        if (e instanceof NotDoneError) trouble = /busy|not-answering/.test(e.message) ? trouble : e.message
        else this.cfg.onError?.(`Google: ${kind}`, e)
      }
    }
    await this.wait(who, trouble ? LATER_MS : EVERY_MS, trouble)
  }
  private async wait(who: Person, ms: number, trouble: string | null): Promise<void> {
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerGoogleLook" SET "lookAt" = $3::timestamptz, "trouble" = $4 WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, new Date(this.now() + ms).toISOString(), trouble?.slice(0, 100) ?? null))
  }
  private async row(who: Person): Promise<Row> {
    return (await this.cfg.db.tx((q) => q<Row>(`SELECT "eventsTo","filesTo","events" FROM "CoworkerGoogleLook" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)))[0] ?? { eventsTo: null, filesTo: null, events: null }
  }
  /** From when on changes are asked for. The first time that is when the job was made. */
  private from(last: Date | null, since: Date): Date {
    return new Date(Math.max(last ? last.getTime() - OVERLAP_MS : since.getTime(), this.now() - FARTHEST_MS))
  }

  private async events(who: Person, since: Date): Promise<void> {
    const now = this.now()
    const row = await this.row(who)
    const [begin, ahead, from] = [new Date(now).toISOString(), new Date(now + AHEAD_MS).toISOString(), this.from(row.eventsTo, since)]
    const r = await this.cfg.google.calendar.seen(who, { from: begin, to: ahead, since: from.toISOString() })
    const isOutside = outsideOf(await this.cfg.db.tx((q) => firmPeople(q, who.orgId)))
    const touched = new Set(r.events.map((e) => e.id))
    // The first time: how things stand now is no news, only what changed since the job was made.
    const known: Known = row.events ?? Object.fromEntries((await this.cfg.google.calendar.seen(who, { from: begin, to: ahead, since: null })).events.filter((e) => !touched.has(e.id)).map((e) => [e.id, span(e, isOutside(e.by))]))
    const found = eventNews(r.events, known, from.getTime(), isOutside)
    const kept = Object.fromEntries(Object.entries(found.known).filter(([, s]) => !over(s, now)).sort(([, a], [, b]) => (a < b ? -1 : 1)).slice(0, MOST_KNOWN))
    const last = r.more ? r.events.at(-1)?.updated : undefined
    await this.keep(who, found.news, `"eventsTo" = $3::timestamptz, "events" = $4::jsonb`, [last ?? begin, JSON.stringify(kept)])
  }

  private async files(who: Person, since: Date): Promise<void> {
    const now = this.now()
    const r = await this.cfg.google.drive.fresh(who, this.from((await this.row(who)).filesTo, since).toISOString())
    const people = await this.cfg.db.tx((q) => firmPeople(q, who.orgId))
    const news = r.files.filter((f) => f.id !== '' && Number.isFinite(Date.parse(f.at))).map((f): News => ({
      key: `drive:${f.id}`, kind: 'drive-file', ref: f.id, place: f.folder && f.folder.slice(0, 300), placeId: f.folderId, outside: !f.mine && !(f.owner !== null && people.has(f.owner.toLowerCase())), at: f.at,
      line: `New file "${clean(f.name, 150)}" in Google Drive${f.folder ? `, folder "${clean(f.folder, 80)}"` : ''}${f.by ? `, from ${clean(f.by, 60)}` : ''} (its id: ${f.id.slice(0, 100)})`,
    }))
    await this.keep(who, news, `"filesTo" = $3::timestamptz`, [(r.more ? r.files.at(-1)?.at : undefined) ?? new Date(now).toISOString()])
  }

  /** The news and how far it was read, in one step: a crash loses nothing and tells nothing twice. */
  private async keep(who: Person, news: readonly News[], set: string, values: unknown[]): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      if (news.length > 0) await q(
        `INSERT INTO "CoworkerGoogleNews" ("organizationId","userId","key","kind","ref","line","place","placeId","outside","at") SELECT $1, $2, x."key", x."kind", x."ref", x."line", x."place", x."placeId", x."outside", x."at" FROM jsonb_to_recordset($3::jsonb) AS x("key" text, "kind" text, "ref" text, "line" text, "place" text, "placeId" text, "outside" boolean, "at" timestamptz) ON CONFLICT DO NOTHING`,
        who.orgId, who.userId, JSON.stringify(news))
      await q(`UPDATE "CoworkerGoogleLook" SET ${set} WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, ...values)
    })
  }

  /** Once an hour. Old news starts nothing any more, and nobody looks for those who wait for nothing. */
  async clean(): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      await q(`DELETE FROM "CoworkerGoogleNews" WHERE "at" < $1::timestamptz`, new Date(this.now() - KEPT_DAYS * DAY).toISOString())
      await q(`DELETE FROM "CoworkerGoogleLook" l WHERE NOT EXISTS (SELECT 1 FROM ${WAITS} w WHERE w."organizationId" = l."organizationId" AND w."userId" = l."userId")`)
    })
  }
}

/** Why Google could not be read for this person at the last look, or null. */
export const googleTrouble = async (q: Query, who: Person): Promise<string | null> => (await q<{ trouble: string | null }>(`SELECT "trouble" FROM "CoworkerGoogleLook" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId))[0]?.trouble ?? null
