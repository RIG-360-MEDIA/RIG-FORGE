/**
 * The server looks at a person's new emails by itself, but only while they wait for one: an email that may start a job, or an
 * answer they asked to be told about. Only the top lines are read here. One look at a time for each person, every few minutes.
 */
import type { CoworkerDb, Query } from './db'
import { inTime } from './in-time'
import type { Person } from './passkeys'
import { closedFor, closedTools } from './rights'
import { NotDoneError } from './tools'

const EVERY_MS = 5 * 60_000
/** After "not connected" or "not allowed": trying again soon changes nothing. */
const LATER_MS = 60 * 60_000
const LONGEST_MS = 60_000

/** One thing that waits for emails. Says whether anything of it is still on. */
export interface LookPart { name: string; /** The tool it belongs to: where an admin closed that, this part rests. */ tool: string; lookFor: (who: Person) => Promise<boolean>; /** Told to the person, on their list. */ trouble?: (who: Person, why: string | null) => Promise<void> }
export interface LookConfig { db: CoworkerDb; parts: readonly LookPart[]; stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>; now?: () => number; onError?: (part: string, e: unknown) => void; /** Shorter in tests. */ longestMs?: number; /** False: nothing may run now. */ mayWork?: () => Promise<boolean> }

/** From now on this person's emails are looked at. */
export async function lookFrom(q: Query, who: Person, now: Date): Promise<void> {
  await q(`INSERT INTO "CoworkerMailLook" ("organizationId","userId","lookAt") VALUES ($1,$2,$3::timestamptz) ON CONFLICT ("organizationId","userId") DO UPDATE SET "lookAt" = LEAST("CoworkerMailLook"."lookAt", EXCLUDED."lookAt")`, who.orgId, who.userId, now.toISOString())
}

export class MailLook {
  private readonly now: () => number
  constructor(private readonly cfg: LookConfig) { this.now = cfg.now ?? Date.now }

  /** Everybody whose turn it is. Two workers at once never take the same person. */
  async look(): Promise<number> {
    let n = 0
    for (; n < 500; n++) {
      const who = await this.next()
      if (!who) break
      await this.one(who)
    }
    return n
  }

  private stopping: (() => void) | null = null
  private stopped = false
  stop(): void { this.stopped = true; this.stopping?.() }
  /** Its own round, next to the workers. */
  async keepGoing(idleMs = 30_000): Promise<void> {
    while (!this.stopped) {
      try { if (!this.cfg.mayWork || (await this.cfg.mayWork())) await this.look() } catch (e) { this.cfg.onError?.('emails', e) }
      if (!this.stopped) await new Promise<void>((r) => { const t = setTimeout(r, idleMs); this.stopping = () => { clearTimeout(t); r() } })
    }
  }

  /** The next look is noted before this one begins, so a crash in between costs one round and no more. */
  private async next(): Promise<Person | null> {
    const now = this.now()
    const [r] = await this.cfg.db.tx((q) => q<{ organizationId: string; userId: string }>(
      `UPDATE "CoworkerMailLook" l SET "lookAt" = $2::timestamptz FROM (SELECT "organizationId","userId" FROM "CoworkerMailLook" WHERE "lookAt" <= $1::timestamptz ORDER BY "lookAt" LIMIT 1 FOR UPDATE SKIP LOCKED) d
       WHERE l."organizationId" = d."organizationId" AND l."userId" = d."userId" RETURNING l."organizationId", l."userId"`, new Date(now).toISOString(), new Date(now + EVERY_MS).toISOString()))
    return r ? { orgId: r.organizationId, userId: r.userId } : null
  }

  private async one(who: Person): Promise<void> {
    const off = await this.cfg.db.tx(async (q) => ((await this.cfg.stillHere(q, who.orgId, who.userId)) ? offFor(q, who) : null))
    if (!off) return this.wait(who, LATER_MS)
    const [open, resting] = [this.cfg.parts.filter((p) => off(p.tool) === null), this.cfg.parts.filter((p) => off(p.tool) !== null)]
    let on = false
    let trouble: string | null = null
    for (const p of open) {
      try {
        if (await inTime(p.lookFor(who), this.cfg.longestMs ?? LONGEST_MS, 'looking at new emails took too long')) on = true
      } catch (e) {
        on = true
        if (e instanceof NotDoneError) trouble = /busy|not-answering/.test(e.message) ? trouble : e.message
        else this.cfg.onError?.(`emails: ${p.name}`, e)
      }
    }
    for (const p of open) await p.trouble?.(who, trouble)
    for (const p of resting) await p.trouble?.(who, off(p.tool))
    if (trouble || (!on && resting.length > 0)) return this.wait(who, LATER_MS)
    // Nothing waits any more: nobody looks. A new wish made in the meantime has set an earlier time and stays.
    if (!on) await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerMailLook" WHERE "organizationId" = $1 AND "userId" = $2 AND "lookAt" > $3::timestamptz`, who.orgId, who.userId, new Date(this.now()).toISOString()))
  }
  private async wait(who: Person, ms: number): Promise<void> {
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerMailLook" SET "lookAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, new Date(this.now() + ms).toISOString()))
  }
}
/** Why Forge may not look at emails (or into the calendar, or Drive) for this tool now: turned off for the firm or for this person, or closed for this person. Null: it may. */
export async function offFor(q: Query, who: Person, base: 'mail' | 'calendar' | 'drive' = 'mail'): Promise<(tool: string) => 'switched-off' | 'closed-for-you' | null> {
  const switches = await q<{ target: string }>(`SELECT CASE "scope" WHEN 'tool' THEN "target" ELSE '*' END AS "target" FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND ("scope" IN ('all','tool') OR ("scope" = 'person' AND "target" = $2))`, who.orgId, who.userId)
  const closed = closedTools(await closedFor(q, who))
  return (tool) => (switches.some((s) => ['*', base, tool].includes(s.target)) ? 'switched-off' : closed.has(base) || closed.has(tool) ? 'closed-for-you' : null)
}
