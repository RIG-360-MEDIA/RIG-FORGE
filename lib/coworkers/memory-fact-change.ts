/**
 * One yes for a fact that changed, wherever it stands. The card shows every sentence as it is and as it will be. What the
 * person may decide is changed at once, all of it or nothing; the rest waits for the one who may. Every place can be put
 * back: notes and skills keep their old version, a repeating job gets its old words again.
 */
import { sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY } from './job-family'
import { cameFrom, holdersFor, lookForOld, placesIn, reworded, says, type Changed, type Holder, type Place } from './memory-facts'
import { HOLD_SAYS } from './memory-hold'
import { saidIn } from './memory-typed'
import { mayAccept, Notes, type NoteDb } from './notes'
import { ownWords } from './own-words'
import type { Person } from './passkeys'
import { tellOpenJobs } from './skill-news'
import { skillFor } from './skills'
import { editSchedule } from './standing-set'
import { NotDoneError, type BeforeContext, type CardNote, type Noted } from './tools'

export interface FactChange extends Changed { places: Place[] }
export interface FactDone { changed: Place[]; suggested: Place[]; /** How each was left, to see later whether somebody changed it since. */ still: Record<string, string> }
type Job = Person & { jobId: string }

const SEEN_ONLY = 'hand-on-the-places-exactly-as-you-were-given-them'
const LEFT_OUT = 5
/** Uses the transaction that is open already, so that all of it happens or none. */
const inside = (q: Query): CoworkerDb => ({ tx: (fn) => fn(q) })
const sumOf = (h: Pick<Holder, 'texts'>): string => sha256Hex(JSON.stringify(h.texts)).slice(0, 24)
const idOf = (h: string): { kind: 'note' | 'skill' | 'repeat'; id: string } => { const at = h.indexOf(':'); return { kind: h.slice(0, at) as 'note', id: h.slice(at + 1) } }
const names = (list: ReadonlyArray<{ name: string }>): string => [...new Set(list.map((p) => `“${p.name}”`))].join(', ')
const byHolder = (places: readonly Place[]): Map<string, Place[]> => { const m = new Map<string, Place[]>(); for (const p of [...places].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) m.set(p.id, [...(m.get(p.id) ?? []), p]); return m }

export class FactChanges {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  look(who: Person, a: Changed): ReturnType<typeof lookForOld> { return lookForOld(this.cfg.db, who, a) }

  /** Before the card: only what code found itself goes on it, and the person hears what stays and who decides. */
  async before(a: FactChange, c: BeforeContext): Promise<Noted> {
    const found = await this.cfg.db.tx(async (q) => {
      const holders = await holdersFor(q, c)
      const waits: Place[] = []
      for (const p of a.places) { const h = holders.find((x) => x.id === p.id); if (h && !(await this.may(q, c, h))) waits.push(p) }
      return { all: placesIn(holders, a), waits }
    })
    const [wrong] = a.places.filter((p) => !found.all.some((f) => f.id === p.id && f.name === p.name && f.was === p.was && f.now === p.now))
    if (wrong || new Set(a.places.map((p) => `${p.id}\n${p.was}`)).size < a.places.length) return { stop: SEEN_ONLY, notes: [] }
    const left = found.all.filter((f) => !a.places.some((p) => p.id === f.id && p.was === f.was))
    const some = (list: typeof left): string => list.slice(0, LEFT_OUT).map((p) => `“${p.name}”: ${p.was.slice(0, 160)}`).join(' · ') + (list.length > LEFT_OUT ? ` · and ${list.length - LEFT_OUT} more` : '')
    const [same, other] = [left.filter((p) => p.sure), left.filter((p) => !p.sure)]
    const notes: CardNote[] = []
    if (!(await this.typed(c, a.new))) notes.push({ kind: 'warn', text: `You did not write “${a.new}” yourself in this talk. Check where it comes from.` })
    if (same.length > 0) notes.push({ kind: 'warn', text: `Not in this list, though it seems to say the same: ${some(same)}` })
    if (other.length > 0) notes.push({ kind: 'info', text: `“${a.old}” also stands here and stays, as it may mean something else: ${some(other)}` })
    if (found.waits.length > 0) notes.push({ kind: 'info', text: `You cannot decide about ${names(found.waits)}. There your yes makes a suggestion, and an admin or the project’s lead decides.` })
    return { notes }
  }

  /** All of it or nothing. A sentence that somebody changed since the card was made stops the whole. */
  async change(c: Job, a: FactChange): Promise<FactDone> {
    const typed = await this.typed(c, a.new)
    return this.cfg.db.tx(async (q) => {
      const [job] = await q<{ seen: boolean }>(`SELECT "sawOutsideText" AS seen FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.jobId)
      const outside = !typed && (job?.seen ?? true)
      const done: FactDone = { changed: [], suggested: [], still: {} }
      for (const [h, places] of await this.locked(q, c, a)) {
        const next = this.textsOf(h, places, a.old)
        const may = await this.may(q, c, h)
        const id = h.note ? await this.note(q, c, h.note, next, { outside, jobId: c.jobId, may }) : await this.repeat(q, c, h, next)
        const now = places.map((p) => ({ id, name: p.name, was: p.was, now: p.now }))
        ;(may ? done.changed : done.suggested).push(...now)
        if (may) done.still[id] = sumOf({ texts: next })
      }
      return done
    })
  }

  beforeBack(a: FactChange): Noted { return a.places.every((p) => cameFrom(p, a)) ? { notes: [] } : { stop: SEEN_ONLY, notes: [] } }

  /** Puts the old words back: `was` is how it reads now, `now` how it will read again. */
  async back(c: Person, a: FactChange): Promise<FactDone> {
    if (this.beforeBack(a).stop) throw new NotDoneError(SEEN_ONLY)
    return this.cfg.db.tx(async (q) => {
      const done: FactDone = { changed: [], suggested: [], still: {} }
      for (const [h, places] of await this.locked(q, c, a)) {
        const next = this.textsOf(h, places, a.old)
        if (!(await this.may(q, c, h))) throw new NotDoneError(`not-allowed: “${h.name}” is for an admin or the project’s lead to decide`)
        let id = h.id
        if (h.note) {
          const [old] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'old'`, c.orgId, h.note.replacesId ?? '')
          if (!old) throw new NotDoneError(`its-old-version-is-gone: “${h.name}”`)
          if (JSON.stringify(old.useWhen ? [old.text, old.useWhen] : [old.text]) !== JSON.stringify(next)) throw new NotDoneError(`take-all-places-of-it-together: “${h.name}”`)
          const { kind } = idOf(h.id)
          const r = await new Notes({ db: inside(q), now: this.now, kind: kind === 'skill' ? 'skill' : 'fact' }).takeBack(c, h.note.id)
          if (!r.ok) throw new NotDoneError(r.why === 'on-hold' ? `${HOLD_SAYS}: “${h.name}”` : `cannot-be-put-back: “${h.name}”`)
          id = `${kind}:${old.id}`
        } else await this.repeat(q, c, h, next)
        done.changed.push(...places.map((p) => ({ id, name: p.name, was: p.was, now: p.now })))
        done.still[id] = sumOf({ texts: next })
      }
      return done
    })
  }

  /** One line about the first that is not as the coworker left it, or null. */
  async since(who: Person, still: unknown, a: FactChange): Promise<string | null> {
    const was = (still ?? {}) as Record<string, string>
    const now = new Map((await this.cfg.db.tx((q) => holdersFor(q, who))).map((h) => [h.id, h]))
    const other = a.places.find((p) => { const h = now.get(p.id); return !h || was[p.id] !== sumOf(h) })
    return other ? `“${other.name}” was changed or taken away since.` : null
  }

  /** For a lost answer: which of these read the new way already, or wait to. Putting a note back takes the newer one away. */
  async stands(who: Person, a: FactChange, how: 'change' | 'back'): Promise<boolean[]> {
    return this.cfg.db.tx(async (q) => {
      const now = new Map((await holdersFor(q, who)).map((h) => [h.id, h]))
      return Promise.all(a.places.map(async (p) => {
        const { kind, id } = idOf(p.id)
        if (kind === 'repeat') { const h = now.get(p.id); return h !== undefined && !h.texts.some((t) => t.includes(p.was)) && h.texts.some((t) => t.includes(p.now)) }
        if (how === 'back') return !now.has(p.id)
        return (await q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "status" IN ('kept','proposed') AND strpos("text" || E'\\n' || COALESCE("useWhen", ''), $3) > 0 AND "replacesId" = $2 LIMIT 1`, who.orgId, id, p.now)).length > 0
      }))
    })
  }

  // --- the small parts ---------------------------------------------------------------------------------------------------

  private may(q: Query, who: Person, h: Holder): Promise<boolean> { return h.note ? mayAccept(q, who, h.scope, h.projectId) : Promise.resolve(true) }

  /** Did the person write the new words with their own hands in this talk? Pasted text does not count. */
  private async typed(c: Job, value: string): Promise<boolean> {
    const said = await this.cfg.db.tx(async (q) => { const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, c.orgId, c.jobId); return root ? saidIn(q, c.orgId, c.userId, root.id) : [] })
    const onCards = (await ownWords(this.cfg.db, c)).filter((w) => !said.some((s) => s.at.getTime() === w.at.getTime())).map((w) => w.text)
    return [...said.flatMap((s) => s.typed), ...onCards].some((t) => says(t, value))
  }

  /** What is to be changed, locked in one order, and read only then: a change of somebody else that came first is seen. */
  private async locked(q: Query, c: Person, a: FactChange): Promise<Array<[Holder, Place[]]>> {
    const wanted = byHolder(a.places)
    const ids = [...wanted.keys()].map(idOf)
    const [noteIds, repeatIds] = [ids.filter((i) => i.kind !== 'repeat').map((i) => i.id), ids.filter((i) => i.kind === 'repeat').map((i) => i.id)]
    // The same locks as for writing a note, first and in one order.
    const places = (await q<{ place: string }>(`SELECT DISTINCT "organizationId" || E'\\n' || "scope" || E'\\n' || CASE "scope" WHEN 'me' THEN "userId" ELSE COALESCE("projectId", '') END AS place FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, c.orgId, noteIds)).map((r) => r.place).sort()
    for (const p of places) await q(`SELECT pg_advisory_xact_lock(7208, hashtext($1))::text`, p)
    await q(`SELECT "id" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) ORDER BY "id" FOR UPDATE`, c.orgId, noteIds)
    await q(`SELECT "id" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) ORDER BY "id" FOR UPDATE`, c.orgId, repeatIds)
    const now = new Map((await holdersFor(q, c)).map((h) => [h.id, h]))
    return [...wanted].map(([id, list]) => { const h = now.get(id); if (!h) throw new NotDoneError(`changed-since: “${list[0]!.name}” is not there any more. Look again with knowledge.places`); return [h, list] })
  }

  private textsOf(h: Holder, places: readonly Place[], old: string): string[] {
    const changed = h.texts.map((t) => { const here = places.filter((p) => t.includes(p.was)); return { here, text: here.length === 0 ? t : reworded(t, here, old) } })
    if (changed.some((x) => x.text === null) || places.some((p) => !changed.some((x) => x.here.includes(p)))) throw new NotDoneError(`changed-since: “${h.name}” reads another way now. Look again with knowledge.places`)
    return changed.map((x) => x.text!)
  }

  private async note(q: Query, c: Person, n: NoteDb, texts: readonly string[], o: { outside: boolean; jobId: string; may: boolean }): Promise<string> {
    const skill = n.kind === 'skill'
    const named = (id: string): string => `${skill ? 'skill' : 'note'}:${id}`
    const [text, useWhen] = [texts[0]!, texts[1] ?? null]
    if (!o.may) {
      const [waits] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "status" = 'proposed' AND "replacesId" = $2 AND "text" = $3 LIMIT 1`, c.orgId, n.id, text)
      if (waits) return named(waits.id)
    }
    const [before] = skill ? await q<{ state: string }>(`SELECT "state" FROM "CoworkerSkill" WHERE "organizationId" = $1 AND "noteId" = $2`, c.orgId, n.id) : []
    const r = await new Notes({ db: inside(q), now: this.now, kind: n.kind }).reword(q, c, n, { text, useWhen, outside: o.outside, jobId: skill ? null : o.jobId, may: o.may })
    if (!r.ok) throw new NotDoneError(`${r.why}: “${n.topic}”${r.free ? `, make it ${r.free} letters shorter` : ''}`)
    if (skill) {
      await q(`UPDATE "CoworkerNote" SET "says" = $3::text[], "why" = 'A fact changed' WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, r.id, n.says ?? [])
      // It is the same way of working: on trial, in use or put away as before.
      if (o.may && before) await q(`UPDATE "CoworkerSkill" SET "state" = $3 WHERE "organizationId" = $1 AND "noteId" = $2`, c.orgId, r.id, before.state)
      const s = o.may ? await skillFor(q, c, r.id) : null
      if (s) await tellOpenJobs(q, c, s, new Date(this.now()))
    }
    return named(r.id)
  }

  private async repeat(q: Query, c: Person, h: Holder, texts: readonly string[]): Promise<string> {
    const r = await editSchedule(q, c, idOf(h.id).id, { goal: texts[0]!, ...(texts[1] === undefined ? {} : { doneWhen: texts[1] }) }, new Date(this.now()))
    if (!r.ok) throw new NotDoneError(`${r.why}: “${h.name}”`)
    return h.id
  }
}
