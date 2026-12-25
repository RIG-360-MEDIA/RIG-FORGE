/**
 * Memory (F11) and company knowledge (F10). A person's own notes are only theirs; a project's belong to its people; the
 * firm's to everyone in it. A coworker may write to a person's memory, unless it has read outside text in that job: then,
 * and always for project and firm notes, a person must accept it first. Notes are facts to use, never orders.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { datesIn, dayOf, spanOf } from './memory-dates'
import { bringBack, endNote } from './memory-end'
import { forgetNote, lockJobsOf, mayLearn, placesOf, type NotePlaces } from './memory-forget'
import { noteHeld } from './memory-hold'
import { tidy } from './memory-letters'
import { CARD, CARD_CHARS, nearNotes, overFirm, overPins, sameFact, shareWord, type NearNote } from './memory-near'
import { neverLearn } from './memory-never'
import { sayNo, saidNoTo, takeBackNo } from './memory-no'
import { appsGone, appsRead, withTheirApps } from './memory-source'
import { rank, subjectOf } from './memory-pick'
import { saidIn } from './memory-typed'
import { areaOf, goesOut, isDelicate, isRule, leadsOut, type Area } from './memory-rules'
import { soundOf } from './memory-sound'
import { usedBy } from './memory-used'
import { wipeJobs } from './memory-wipe'
import type { Person } from './passkeys'
import { findCoworker } from './people'
import { appendRecord } from './record'
import { MAX_NOTE, MAX_SKILL, MAX_TOPIC, MAX_WHEN } from './sizes'
import { mayWorkOn } from './start'

export type Scope = 'me' | 'project' | 'firm'
export type Gone = { ok: true } | { ok: false; why: 'not-allowed' | 'nothing-to-undo' | /** An admin keeps it on purpose. */ 'on-hold' }
export interface NoteView { id: string; scope: Scope; projectId: string | null; topic: string; text: string; useWhen: string | null; status: 'kept' | 'proposed'; /** Waits for its own person to pass it on. Nobody else sees it. */ toShare: boolean; mine: boolean; fromOutside: boolean; source: string | null; by: string; changedAt: Date; before: string | null; canChange: boolean; canUndo: boolean; /** Given to every job. */ always: boolean; area: Area; writtenBy: WrittenBy; /** The person's own words behind it. */ quote: string | null; saidAt: Date; /** Days, as 2026-12-23. */ trueFrom: string | null; trueUntil: string | null; /** Jobs it was given to, and when last. */ used: number; usedAt: Date | null; wrong: number; /** What somebody would say when it matters: it then comes up by itself. */ phrases: string[]; /** The app it came from is not connected now, so it is not used. */ rests: boolean; /** Only this coworker is given it. */ onlyFor: string | null; /** How often the person said it, in different talks. */ said: number }
export type WrittenBy = 'person' | 'coworker' | 'learned'
export type NoteFailure = 'not-found' | 'not-allowed' | 'empty' | 'holds-a-secret' | 'too-many-notes' | 'memory-is-off' | 'too-personal' | /** A fault of a day, or a guess (HE2). */ 'not-worth-keeping' | /** The person had it forgotten (M4). */ 'was-forgotten' | /** What every job reads is full: `free` letters must go. */ 'no-room' | /** One like it is there under another name (OC26): `near`. */ 'one-like-it' | /** The person said no to the same thing before (PJ9). */ 'said-no' | /** What it would replace is not what the person saw. */ 'changed-since'
export type NoteResult = { ok: true; id: string; status: 'kept' | 'proposed' } | { ok: false; why: NoteFailure; free?: number; near?: NearNote[] }
export interface NoteFound { id: string; scope: Scope; topic: string; text: string; useWhen: string | null; source: string | null; /** When it was said. */ changedAt: Date; fromOutside: boolean; /** The day it stopped being true. */ until: string | null }
export interface NoteVersion { id: string; text: string; quote: string | null; writtenBy: WrittenBy; from: string; /** The last day it was true. */ until: string | null; state: 'now' | 'ended' | 'corrected' }
export interface NoteDb {
  organizationId: string; id: string; scope: Scope; userId: string; projectId: string | null; topic: string; text: string; useWhen: string | null; kind: NoteKind; jobId: string | null; status: 'kept' | 'proposed' | 'old'; passedOn: boolean; toShare?: boolean; fromOutside: boolean; source: string | null; changedAt: Date; createdAt: Date; sound: string | null; quote: string | null; writtenBy: WrittenBy | null; area: Area; always: boolean; saidAt: Date | null; trueFrom: Date | null; trueUntil: Date | null; endedBy: string | null; used: number; usedAt: Date | null; wrong: number; phrases: string[]; fromApps: string[]; onlyFor: string | null; saidIn: string[]; replacesId?: string | null; says?: string[] | null; byName?: string | null; before?: string | null; canChange?: boolean; canUndo?: boolean }

/** Skills (F24) are kept by the same rules: who sees them, who accepts them, and what is never written down. */
export type NoteKind = 'fact' | 'skill'
const MAX_NOTES: Record<Scope, number> = { me: 300, project: 500, firm: 3000 }
const UNDO_DAYS = 30
/** A search shows ten; skills and the page may take more of the list. */
const MOST_FOUND = 20
const ENDED_FOUND = 3
const MOST_READ = 5000
/** Marked wrong this often, a note is no longer handed over at the start of a job. */
export const TOO_WRONG = 2

/** Keys, passwords, codes, card and id numbers are never remembered. */
export function holdsSecret(text: string): boolean {
  return /\b(sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|\beyJ[\w-]+\.[\w-]+|\b[A-Z]{5}\d{4}[A-Z]\b|(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?:[ -]?\d{1,7})?(?!\d)|-----BEGIN/i.test(text)
    || /(pass\s?word|passcode|passwd|\bpwd\b|\bm?pin\b(?!\s?code)|\botp\b|\bcvv\b|पासवर्ड|ओटीपी)\s*(?:is|=|:|-|है)?\s*\S*\d/iu.test(text)
}

const isAdmin = async (q: Query, who: Person): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 1
const leads = async (q: Query, who: Person, projectId: string): Promise<boolean> =>
  (await q(`SELECT 1 AS x FROM "Project" WHERE "id" = $1 AND "organizationId" = $2 AND "leadId" = $3`, projectId, who.orgId, who.userId)).length === 1 || isAdmin(q, who)

/** Who may decide about a note `n` of a project or the firm: an admin, or who leads the project. `$1` firm, `$2` person. */
const DECIDES = `EXISTS (SELECT 1 FROM "User" a WHERE a."id" = $2 AND a."organizationId" = $1 AND a."role"::text IN ('ADMIN','SUPER_ADMIN')) OR EXISTS (SELECT 1 FROM "Project" l WHERE l."organizationId" = $1 AND l."id" = n."projectId" AND l."leadId" = $2)`
/** It waits, its person cannot decide alone, and they have not passed it on: nobody else knows of it. */
export const TO_SHARE = `(n."status" = 'proposed' AND n."scope" <> 'me' AND n."userId" = $2 AND NOT n."passedOn" AND NOT (${DECIDES}))`
/**
 * Everything a person may read: their own, their projects', and the firm's. `$1` firm, `$2` person. One that only waits is
 * seen by its person, and by who decides once its person passed it on: it may come out of a private talk or email.
 */
export const MINE = `n."organizationId" = $1 AND (n."status" <> 'proposed' OR n."userId" = $2 OR (n."passedOn" AND (${DECIDES}))) AND ((n."scope" = 'me' AND n."userId" = $2) OR n."scope" = 'firm' OR (n."scope" = 'project' AND EXISTS (
  SELECT 1 FROM "Project" p JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1 WHERE p."id" = n."projectId" AND p."organizationId" = $1
    AND (u."role"::text IN ('ADMIN','SUPER_ADMIN') OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2)))))`

export class Notes {
  private readonly now: () => number
  private readonly kind: NoteKind
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number; kind?: NoteKind }) { this.now = cfg.now ?? Date.now; this.kind = cfg.kind ?? 'fact' }

  async isAdmin(who: Person): Promise<boolean> { return this.cfg.db.tx((q) => isAdmin(q, who)) }
  async memoryOn(who: Person): Promise<boolean> { return this.cfg.db.tx((q) => memoryOn(q, who)) }
  /** Learning by itself after a talk. Remembering what the person or a coworker writes down stays as it is. */
  async setLearning(who: Person, on: boolean): Promise<void> {
    await this.cfg.db.tx((q) => q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","learnOn") VALUES ($1,$2,$3::boolean) ON CONFLICT ("organizationId","userId") DO UPDATE SET "learnOn" = $3::boolean`, who.orgId, who.userId, on))
  }
  learning(who: Person): Promise<boolean> { return this.cfg.db.tx((q) => learnOn(q, who)) }
  async setMemory(who: Person, on: boolean): Promise<void> {
    await this.cfg.db.tx((q) => q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","memoryOn") VALUES ($1,$2,$3::boolean) ON CONFLICT ("organizationId","userId") DO UPDATE SET "memoryOn" = $3::boolean`, who.orgId, who.userId, on))
  }

  /** For the page. Another person's own memory is never here, not even for an admin. */
  async list(who: Person): Promise<NoteView[]> {
    const rows = await this.cfg.db.tx((q) => q<NoteDb>(
      `SELECT n.*, (n."scope" = 'me' OR ${DECIDES}) AS "canChange", ${TO_SHARE} AS "toShare",
              EXISTS (SELECT 1 FROM "CoworkerNote" b WHERE b."id" = n."replacesId" AND b."status" = 'old') AS "canUndo",
              (SELECT "name" FROM "User" WHERE "id" = n."userId") AS "byName",
              (SELECT o."text" FROM "CoworkerNote" o WHERE o."organizationId" = $1 AND n."status" = 'proposed' AND o."status" = 'kept' AND o."kind" = n."kind" AND o."scope" = n."scope" AND (lower(o."topic") = lower(n."topic") OR o."id" = n."replacesId") AND o."projectId" IS NOT DISTINCT FROM n."projectId" AND (n."scope" <> 'me' OR o."userId" = n."userId") ORDER BY (lower(o."topic") = lower(n."topic")) DESC LIMIT 1) AS "before"
       FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND n."status" <> 'old' ORDER BY (n."status" = 'proposed') DESC, n."changedAt" DESC, n."id" LIMIT 1000`, who.orgId, who.userId))
    const gone = await this.cfg.db.tx((q) => appsGone(q, who, rows.flatMap((n) => n.fromApps)))
    return rows.map((n) => ({ rests: n.fromApps.some((a) => gone.has(a)), id: n.id, scope: n.scope, projectId: n.projectId, topic: n.topic, text: n.text, useWhen: n.useWhen, status: n.status as NoteView['status'], toShare: n.toShare ?? false, mine: n.userId === who.userId, fromOutside: n.fromOutside, source: n.source, by: n.byName ?? 'Someone who left', changedAt: n.changedAt, before: n.before ?? null, canChange: n.canChange ?? false, canUndo: (n.canUndo ?? false) && (n.canChange ?? false), ...more(n), quote: n.userId === who.userId ? n.quote : null }))
  }

  /** What was true once and has ended, newest first. Each can be forgotten like any other note. */
  async ended(who: Person): Promise<Array<{ id: string; scope: Scope; projectId: string | null; topic: string; text: string; from: string | null; until: string | null }>> {
    const rows = await this.cfg.db.tx((q) => q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND n."status" = 'old' AND n."endedBy" IS NOT NULL ORDER BY n."changedAt" DESC, n."id" LIMIT 500`, who.orgId, who.userId))
    return rows.map((n) => ({ id: n.id, scope: n.scope, projectId: n.projectId, topic: n.topic, text: n.text, from: n.trueFrom && isoDay(n.trueFrom), until: n.trueUntil && isoDay(n.trueUntil) }))
  }

  /** A person writes or changes a note on the page. */
  write(who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; useWhen?: string; /** Give it to every job. Left out: worked out from the words. */ always?: boolean; /** The fact itself changed: the old one is kept with its dates instead of being corrected. */ changed?: boolean; phrases?: readonly string[]; /** Id of the one this takes the place of. */ replaces?: string; /** A rule for one coworker only. */ onlyFor?: string }): Promise<NoteResult> {
    return this.cfg.db.tx(async (q) => {
      const only = a.onlyFor ? await oneCoworker(q, who, a.scope, a.onlyFor) : null
      if (a.onlyFor && !only) return { ok: false, why: 'not-found' }
      // The id comes from the page: one of somebody else, or one that is gone, is nothing to write over.
      if (a.replaces && !(await this.like(q, who, a)).some((n) => n.id === a.replaces)) return { ok: false, why: 'not-found' }
      // Typed by the person themselves: that takes back an earlier "forget this".
      if (this.kind === 'fact') { await mayLearn(q, who, { ...a, typed: true }); await takeBackNo(q, who, a) }
      // The name says who it is for, so a rule for one stands beside the rule for all.
      const topic = only && !tidy(a.topic).endsWith(only.mark) ? `${tidy(a.topic)}${only.mark}` : a.topic
      return this.put(q, who, { ...a, topic, onlyFor: only?.id, useWhen: a.useWhen ?? null, status: 'kept', fromOutside: false, source: null, jobId: null, writtenBy: 'person', ends: a.changed ?? false })
    })
  }

  /** A person suggests one; someone who may accept it decides. */
  suggest(who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; useWhen?: string }): Promise<NoteResult> {
    return this.cfg.db.tx((q) => this.put(q, who, { ...a, useWhen: a.useWhen ?? null, status: 'proposed', passedOn: true, fromOutside: false, source: null, jobId: null, writtenBy: 'person' }))
  }

  /** The same note with other words in it, for a fact that changed. All else about it stays. Without `may` it waits beside the old one; the person's yes to the change passed it on. */
  reword(q: Query, who: Person, n: NoteDb, a: { text: string; useWhen: string | null; outside: boolean; jobId: string | null; may: boolean }): Promise<NoteResult> {
    return this.put(q, who, {
      scope: n.scope, projectId: n.projectId, topic: n.topic, text: a.text, useWhen: a.useWhen, status: a.may ? 'kept' : 'proposed', passedOn: true, fromOutside: n.fromOutside || a.outside, source: n.source, jobId: a.jobId,
      writtenBy: a.may ? n.writtenBy ?? 'person' : 'coworker', always: n.always, ends: this.kind === 'fact', phrases: n.phrases, replaces: n.id, fromApps: n.fromApps, onlyFor: n.onlyFor ?? undefined,
    })
  }

  /** A coworker writes one down. */
  async fromCoworker(who: Person & { jobId: string }, a: { scope: Scope; projectId: string | null; topic: string; text: string; source: string | null; useWhen?: string; phrases?: readonly string[]; replaces?: { id: string; topic: string }; /** Looked at the ones like it: this is about something else. */ other?: boolean }): Promise<NoteResult> {
    return this.cfg.db.tx(async (q) => {
      const [job] = await q<{ sawOutsideText: boolean }>(`SELECT "sawOutsideText" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, who.jobId)
      if (this.kind === 'fact' && a.scope === 'me' && !(await memoryOn(q, who))) return { ok: false, why: 'memory-is-off' }
      if (this.kind === 'fact' && a.scope !== 'me' && isDelicate(`${a.topic} ${a.text}`)) return { ok: false, why: 'too-personal' }
      if (this.kind === 'fact' && neverLearn(`${a.topic}. ${a.text}`)) return { ok: false, why: 'not-worth-keeping' }
      const typed = this.kind === 'fact' ? await typedIn(q, who) : []
      const learn = this.kind === 'fact' ? await mayLearn(q, who, { ...a, typed }) : 'yes'
      if (learn === 'no') return { ok: false, why: 'was-forgotten' }
      if (this.kind === 'fact' && (await saidNoTo(q, who, a, typed))) return { ok: false, why: 'said-no' }
      const outside = job?.sawOutsideText ?? true
      const own = this.kind === 'fact' && a.scope === 'me' && !outside
      // What the person typed themselves is not written over by a coworker: that waits for them.
      const named = a.replaces ? (await this.like(q, who, a)).find((n) => n.id === a.replaces!.id && n.topic === a.replaces!.topic) : undefined
      if (a.replaces && !named) return { ok: false, why: 'not-found' }
      const old = named ?? (await this.live(q, who, a))
      // One that waits for the person is not held back: they see both.
      if (own && learn === 'yes' && !old && !a.other) {
        const near = nearNotes(a.topic, a.text, await this.like(q, who, a))
        if (near.length > 0) return { ok: false, why: 'one-like-it', near: near.map((n) => ({ id: n.id, topic: n.topic, text: n.text.slice(0, 300) })) }
      }
      if (old && own && old.text === tidy(a.text)) return { ok: true, id: old.id, status: 'kept' }
      const text = this.kind === 'fact' ? datesIn(a.text, new Date(this.now())).text : a.text
      return this.put(q, who, { ...a, text: text.length <= MAX_NOTE ? text : a.text, useWhen: a.useWhen ?? null, jobId: who.jobId, fromOutside: outside, status: own && learn === 'yes' && old?.writtenBy !== 'person' ? 'kept' : 'proposed', writtenBy: 'coworker', ends: true, replaces: named?.id, fromApps: this.kind === 'fact' ? await appsRead(q, who.orgId, who.jobId) : [] })
    })
  }

  /**
   * Found by the program after a talk (M9), with the person's own words as proof. It takes the place of a note only when
   * that has the same name and was not typed by the person; anything less sure waits for them, old and new side by side.
   */
  async learned(who: Person & { jobId: string }, a: { topic: string; text: string; quote: string; saidAt: Date; pasted: boolean; corrects: boolean; projectId: string | null; most: number }): Promise<'kept' | 'asked' | 'known' | 'no'> {
    return this.cfg.db.tx(async (q) => {
      if (!(await learnOn(q, who))) return 'no'
      const today = new Date(this.now() - 86_400_000).toISOString()
      const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "writtenBy" = 'learned' AND "createdAt" > $3::timestamptz`, who.orgId, who.userId, today)
      if (Number(n!.n) >= a.most) return 'no'
      const place = { scope: a.projectId ? 'project' as const : 'me' as const, projectId: a.projectId }
      if (a.projectId && isDelicate(`${a.topic} ${a.text}`)) return 'no'
      const typed = await typedIn(q, who)
      const learn = await mayLearn(q, who, { ...a, ...place, typed })
      if (learn === 'no' || (await saidNoTo(q, who, { ...a, ...place }, typed))) return 'no'
      const all = await this.like(q, who, place)
      const waits = await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'fact' AND "status" = 'proposed' LIMIT 500`, who.orgId, who.userId)
      const same = all.find((x) => x.topic.toLowerCase() === a.topic.toLowerCase())
      const near = nearNotes(a.topic, a.text, all)[0]
      const twin = all.find((x) => sameFact(x.text, a.text))
      if (twin && !a.pasted) await this.saidAgain(q, who, twin, a.corrects || isRule(a.quote))
      if (twin || waits.some((x) => sameFact(x.text, a.text))) return 'known'
      const old = same ?? all.find((x) => x.id === near?.id)
      const sure = !a.pasted && learn === 'yes' && !a.projectId && (!old || (old === same && old.writtenBy !== 'person' && (a.corrects || shareWord(old.text, a.text))))
      const r = await this.put(q, who, { ...place, topic: a.topic, text: a.text, status: sure ? 'kept' : 'proposed', fromOutside: a.pasted, source: null, jobId: who.jobId, useWhen: null, writtenBy: 'learned', quote: a.quote, saidAt: a.saidAt, ends: true, replaces: old && old !== same ? old.id : undefined })
      return !r.ok ? 'no' : r.status === 'kept' ? 'kept' : 'asked'
    })
  }

  /** The person had to say the same thing once more: it goes to every job from now on, if there is room, and first (PJ11). */
  private async saidAgain(q: Query, who: Person & { jobId: string }, n: NoteDb, always: boolean): Promise<void> {
    if (n.jobId === who.jobId || n.saidIn.includes(who.jobId)) return
    const pin = always && n.scope === 'me' && !n.always && !n.fromOutside && (await overPins(q, who.orgId, who.userId, [n.id], n.topic.length + n.text.length)) === 0
    await q(`UPDATE "CoworkerNote" SET "saidIn" = "saidIn" || $3::text, "always" = "always" OR $4::boolean WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, n.id, who.jobId, pin)
  }

  private async put(q: Query, who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; status: 'kept' | 'proposed'; /** Its person gave it to who decides. */ passedOn?: boolean; fromOutside: boolean; source: string | null; jobId: string | null; useWhen: string | null; writtenBy: WrittenBy; quote?: string | null; saidAt?: Date; always?: boolean; ends?: boolean; phrases?: readonly string[]; replaces?: string; fromApps?: readonly string[]; onlyFor?: string }): Promise<NoteResult> {
    const source = a.source ? tidy(a.source).slice(0, 500) : null
    const [topic, text] = [tidy(a.topic).replace(/\s+/g, ' '), tidy(a.text)]
    if (topic === '' || text === '' || topic.length > MAX_TOPIC || text.length > (this.kind === 'skill' ? MAX_SKILL : MAX_NOTE)) return { ok: false, why: 'empty' }
    const useWhen = this.kind === 'skill' ? tidy(a.useWhen ?? '').replace(/\s+/g, ' ') : null
    if (useWhen !== null && (useWhen === '' || useWhen.length > MAX_WHEN)) return { ok: false, why: 'empty' }
    if (holdsSecret(`${topic}\n${text}\n${useWhen ?? ''}`) || holdsSecret(source ?? '')) return { ok: false, why: 'holds-a-secret' }
    const projectId = a.scope === 'project' ? a.projectId : null
    if (a.scope === 'project' && (!projectId || !(await mayWorkOn(q, who, projectId)))) return { ok: false, why: 'not-found' }
    if (a.status === 'kept' && !(await mayAccept(q, who, a.scope, projectId))) return { ok: false, why: 'not-allowed' }
    await q(`SELECT pg_advisory_xact_lock(7208, hashtext($1))::text`, `${who.orgId}\n${a.scope}\n${a.scope === 'me' ? who.userId : projectId ?? ''}`)
    const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" <> 'old' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4`, who.orgId, a.scope, who.userId, projectId)
    if (Number(n!.n) >= MAX_NOTES[a.scope]) return { ok: false, why: 'too-many-notes' }
    const id = randomUUID()
    const now = new Date(this.now())
    const said = a.saidAt ?? now
    const span = this.kind === 'fact' ? spanOf(text, said) : { from: dayOf(said), until: null }
    // Only the person's own words make a rule: a coworker cannot give itself an order for ever.
    const always = a.always ?? (this.kind === 'fact' && a.scope !== 'firm' && !a.fromOutside && a.writtenBy !== 'coworker' && isRule(a.quote ?? text))
    const card = this.kind === 'fact' && a.scope === 'me' && topic.toLowerCase() === CARD.toLowerCase()
    if (card && text.length > CARD_CHARS) return { ok: false, why: 'no-room', free: text.length - CARD_CHARS }
    const phrases = [...new Set((a.phrases ?? []).map((p) => tidy(p).replace(/\s+/g, ' ')).filter((p) => p !== '' && p.length <= 120))].slice(0, 5)
    const old = a.status === 'kept' ? await this.live(q, who, { ...a, topic }) : null
    const instead = [old?.id, a.replaces].filter((x): x is string => x !== undefined)
    const over = !always || card || a.status !== 'kept' ? 0 : a.scope === 'me' ? await overPins(q, who.orgId, who.userId, instead, topic.length + text.length) : a.scope === 'firm' ? await overFirm(q, who.orgId, instead, { topic, text }) : 0
    // Asked for by hand: say so. Worked out from the words: keep it, and give it only when it fits.
    if (over > 0 && a.always) return { ok: false, why: 'no-room', free: over }
    const replaced = a.status === 'kept' ? await this.retire(q, who.orgId, a.scope, who.userId, projectId, topic, now, a.ends ? { by: id, on: span.from } : null, a.replaces) : null
    await q(
      `INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","projectId","topic","text","status","fromOutside","source","jobId","replacesId","acceptedBy","createdAt","changedAt","kind","useWhen","writtenBy","quote","saidAt","area","always","sound","trueFrom","trueUntil","phrases","fromApps","onlyFor","passedOn")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::boolean,$10,$11,$12,$13,$14::timestamptz,$14::timestamptz,$15,$16,$17,$18,$19::timestamptz,$20,$21::boolean,$22,$23::date,$24::date,$25::text[],$26::text[],$27,$28::boolean)`,
      id, who.orgId, a.scope, who.userId, projectId, topic, text, a.status, a.fromOutside, source, a.jobId, replaced ?? a.replaces ?? null, a.status === 'kept' ? who.userId : null, now.toISOString(), this.kind, useWhen,
      a.writtenBy, a.quote ?? null, said.toISOString(), areaOf(`${topic} ${text}`), card || (always && over === 0), soundOf(`${topic} ${useWhen ?? ''} ${text}`), span.from, span.until, phrases, [...(a.fromApps ?? [])], a.onlyFor ?? null, a.passedOn ?? false,
    )
    await appendRecord(q, { orgId: who.orgId, event: `note-${a.status}`, jobId: a.jobId, actorId: who.userId, summary: inRecord({ ...a, topic, passedOn: a.passedOn ?? false }) }, now)
    return { ok: true, id, status: a.status }
  }

  /** The live note with this name, if there is one. */
  private async live(q: Query, who: Person, a: { scope: Scope; projectId: string | null; topic: string }): Promise<NoteDb | null> {
    const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" = 'kept' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4 AND lower("topic") = lower($5)`, who.orgId, a.scope, who.userId, a.scope === 'project' ? a.projectId : null, tidy(a.topic).replace(/\s+/g, ' '))
    return n ?? null
  }

  private async kept(q: Query, orgId: string, id: string | null | undefined): Promise<string | null> {
    return id ? ((await q<{ text: string }>(`SELECT "text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'kept'`, orgId, id))[0]?.text ?? null) : null
  }

  /** All live ones in the same place. */
  private like(q: Query, who: Person, a: { scope: Scope; projectId: string | null }): Promise<NoteDb[]> {
    return q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" = 'kept' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4 ORDER BY "changedAt" DESC, "id" LIMIT 1000`, who.orgId, a.scope, who.userId, a.scope === 'project' ? a.projectId : null)
  }

  /** `ended`: it was true and no longer is, so it stays, with its dates. Without it, it was put right, and goes after 30 days. */
  private async retire(q: Query, orgId: string, scope: Scope, userId: string, projectId: string | null, topic: string, now: Date, ended: { by: string; on: string } | null, id: string | null = null): Promise<string | null> {
    const rows = await q<{ id: string }>(
      `UPDATE "CoworkerNote" SET "status" = 'old', "changedAt" = $6::timestamptz, "endedBy" = $7, "trueUntil" = CASE WHEN $7::text IS NULL THEN "trueUntil" ELSE GREATEST(COALESCE("trueFrom", $8::date - 1), $8::date - 1) END WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" = 'kept' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4 AND (lower("topic") = lower($5) OR "id" = $9) RETURNING "id"`,
      orgId, scope, userId, projectId, topic, now.toISOString(), ended?.by ?? null, ended?.on ?? null, id,
    )
    return rows.find((r) => r.id === id)?.id ?? rows[0]?.id ?? null
  }

  /** A person accepts what a coworker proposed, exactly as they saw it, or throws it away. Where somebody else decides, their yes passes it on. `before`: the old text that stood beside it, null for none. */
  async answer(who: Person, id: string, yes: boolean, seen: string, before?: string | null): Promise<NoteResult> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND n."status" = 'proposed' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n || (yes && n.text !== seen)) return { ok: false, why: 'not-found' }
      const own = n.userId === who.userId
      const may = await mayAccept(q, who, n.scope, n.projectId)
      if (!may && !own) return { ok: false, why: 'not-allowed' }
      if (yes && before !== undefined && ((await this.live(q, { orgId: who.orgId, userId: n.userId }, n))?.text ?? (await this.kept(q, who.orgId, n.replacesId)) ?? null) !== before) return { ok: false, why: 'changed-since' }
      const now = new Date(this.now())
      if (yes && !may) {
        // It is not theirs to decide: their yes shows it to who does.
        if (n.passedOn) return { ok: false, why: 'not-allowed' }
        await q(`UPDATE "CoworkerNote" SET "passedOn" = true, "changedAt" = $2::timestamptz WHERE "id" = $1`, id, now.toISOString())
        await appendRecord(q, { orgId: who.orgId, event: 'note-proposed', jobId: null, actorId: who.userId, summary: inRecord({ ...n, passedOn: true }) }, now)
        return { ok: true, id, status: 'proposed' }
      }
      if (!yes) {
        if (this.kind === 'fact') await sayNo(q, who, n, may, now)
        await q(`DELETE FROM "CoworkerNote" WHERE "id" = $1`, id)
        return { ok: true, id, status: 'proposed' }
      }
      const replaced = await this.retire(q, who.orgId, n.scope, n.userId, n.projectId, n.topic, now, n.writtenBy !== 'person' && this.kind === 'fact' ? { by: n.id, on: dayOf(n.trueFrom ?? now) } : null, n.replacesId)
      await q(`UPDATE "CoworkerNote" SET "status" = 'kept', "acceptedBy" = $2, "replacesId" = $3, "changedAt" = $4::timestamptz WHERE "id" = $1`, id, who.userId, replaced, now.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'note-accepted', jobId: null, actorId: who.userId, summary: n.scope === 'me' ? 'own memory' : `${n.scope}: ${n.topic}` }, now)
      return { ok: true, id, status: 'kept' }
    })
  }

  /** It is over and nothing takes its place. It stays with its days. `day`: the last day it is true; today when left out. */
  end(who: Person, id: string, day?: string): Promise<boolean> { return this.cfg.db.tx((q) => endNote(q, who, id, new Date(this.now()), { day })) }
  /** It is true after all. */
  back(who: Person, id: string): Promise<boolean> { return this.cfg.db.tx((q) => bringBack(q, who, id, new Date(this.now()))) }

  async remove(who: Person & { jobId?: string }, id: string): Promise<boolean> { return (await this.forget(who, id)).ok }
  /** Gone for good, with every older version of it. Not while an admin keeps it: then it says so. */
  async forget(who: Person & { jobId?: string }, id: string): Promise<Gone> {
    const gone = await this.cfg.db.tx(async (q): Promise<Gone> => {
      const find = async (lock: string): Promise<NoteDb | null> => {
        const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND (n."status" <> 'old' OR n."endedBy" IS NOT NULL) AND ${MINE} ${lock}`, who.orgId, who.userId, id)
        return n && ((n.status === 'proposed' && n.userId === who.userId) || (await mayAccept(q, who, n.scope, n.projectId))) ? n : null
      }
      const seen = await find('')
      if (!seen) return { ok: false, why: 'not-allowed' }
      if (await noteHeld(q, seen)) return { ok: false, why: 'on-hold' }
      const found = this.kind === 'fact' ? await lockJobsOf(q, seen) : null
      const n = await find('FOR UPDATE')
      if (!n) return { ok: false, why: 'not-allowed' }
      if (this.kind === 'fact') await forgetNote(q, n, new Date(this.now()), who.jobId ?? null, found)
      else await q(
        `DELETE FROM "CoworkerNote" WHERE "id" = $2 OR ("organizationId" = $1 AND "kind" = '${this.kind}' AND "status" = 'old' AND "scope" = $3 AND lower("topic") = lower($4) AND "projectId" IS NOT DISTINCT FROM $5 AND ($3 <> 'me' OR "userId" = $6))`,
        who.orgId, id, n.scope, n.topic, n.projectId, n.userId,
      )
      await appendRecord(q, { orgId: who.orgId, event: 'note-deleted', jobId: null, actorId: who.userId, summary: inRecord(n) }, new Date(this.now()))
      return { ok: true }
    })
    // Now, so the person can see that it is gone. What is left over is done by the worker. So is a job that could not be
    // wiped: the worker tries it again and tells the fault. For the person the note is gone either way.
    if (gone.ok && this.kind === 'fact') await wipeJobs(this.cfg.db, () => this.now(), 25, who.orgId).catch(() => 0)
    return gone
  }

  /** Where else it stands, to show before it is forgotten. Null: not yours to see. */
  async places(who: Person, id: string): Promise<NotePlaces | null> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = 'fact' AND ${MINE}`, who.orgId, who.userId, id)
      return n && (await mayAccept(q, who, n.scope, n.projectId)) ? placesOf(q, n) : null
    })
  }

  /** Puts back what was there before the last change. */
  async undo(who: Person, id: string): Promise<boolean> { return (await this.takeBack(who, id)).ok }
  /** The newer version goes for good, so not while an admin keeps it. */
  async takeBack(who: Person, id: string): Promise<Gone> {
    return this.cfg.db.tx(async (q): Promise<Gone> => {
      const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND n."status" = 'kept' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n?.replacesId || !(await mayAccept(q, who, n.scope, n.projectId))) return { ok: false, why: 'nothing-to-undo' }
      if ((await q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "id" = $1 AND "organizationId" = $2 AND "status" = 'old'`, n.replacesId, who.orgId)).length === 0) return { ok: false, why: 'nothing-to-undo' }
      if (await noteHeld(q, n)) return { ok: false, why: 'on-hold' }
      await q(`DELETE FROM "CoworkerNote" WHERE "id" = $1`, id)
      await q(`UPDATE "CoworkerNote" SET "status" = 'kept', "changedAt" = $2::timestamptz, "endedBy" = NULL, "trueUntil" = NULL WHERE "id" = $1`, n.replacesId, new Date(this.now()).toISOString())
      return { ok: true }
    })
  }

  /**
   * For a coworker. Only accepted notes, of this person, this job's project, and the firm. Best match first. A personal
   * note is left out of work that goes to outsiders.
   */
  search(who: Person & { projectId: string | null; jobId?: string }, scopes: readonly Scope[], text: string): Promise<NoteFound[]> { return this.find(who, scopes, text, `n."status" = 'kept'`, MOST_FOUND) }
  /** What used to be true, with the day it ended. */
  searchEnded(who: Person & { projectId: string | null; jobId?: string }, scopes: readonly Scope[], text: string): Promise<NoteFound[]> { return subjectOf(text).length === 0 ? Promise.resolve([]) : this.find(who, scopes, text, `n."status" = 'old' AND n."endedBy" IS NOT NULL`, ENDED_FOUND) }

  private async find(who: Person & { projectId: string | null; jobId?: string }, scopes: readonly Scope[], text: string, which: string, most: number): Promise<NoteFound[]> {
    return this.cfg.db.tx(async (q) => {
      const use = this.kind === 'fact' && scopes.includes('me') && !(await memoryOn(q, who)) ? scopes.filter((s) => s !== 'me') : scopes
      const all = await q<NoteDb>(
        `SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND ${which} AND n."scope" = ANY($3::text[]) AND (n."scope" <> 'project' OR n."projectId" = $4)
         AND (n."onlyFor" IS NULL OR $5::text IS NULL OR n."onlyFor" = (SELECT j."coworkerId" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $5))
         ORDER BY n."changedAt" DESC, n."id" LIMIT ${MOST_READ}`, who.orgId, who.userId, use, who.projectId, who.jobId ?? null)
      const open = await withTheirApps(q, who, all)
      const rows = (await this.goesOut(q, who)) ? open.filter((n) => areaNow(n) !== 'personal') : open
      const byId = new Map(rows.map((n) => [n.id, n]))
      const found = (subjectOf(text).length === 0 ? rows : rank(text, rows.map((n) => (n.useWhen ? { ...n, text: `${n.useWhen} ${n.text}` } : n))).map((r) => byId.get(r.note.id)!)).slice(0, most)
      if (who.jobId && this.kind === 'fact') await usedBy(q, who.orgId, who.jobId, found.map((n) => ({ id: n.id, why: 'asked' as const })), 'search', new Date(this.now()))
      return found.map((n) => ({ id: n.id, scope: n.scope, topic: tidy(n.topic), text: tidy(n.text), useWhen: n.useWhen, source: n.source && tidy(n.source), changedAt: n.saidAt ?? n.changedAt, fromOutside: leadsOut(n, who.userId), until: n.status === 'old' && n.trueUntil ? isoDay(n.trueUntil) : null }))
    })
  }

  private async goesOut(q: Query, who: Person & { jobId?: string }): Promise<boolean> {
    if (!who.jobId || this.kind !== 'fact') return false
    const [j] = await q<{ coworkerId: string; goal: string }>(`SELECT "coworkerId","goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, who.jobId)
    return j !== undefined && goesOut(j.coworkerId, j.goal)
  }

  /** Every version of one note, newest first, with the days it was true. Only for who may read the note. */
  async history(who: Person, id: string): Promise<NoteVersion[]> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND ${MINE}`, who.orgId, who.userId, id)
      if (!n) return []
      const rows = await q<NoteDb>(
        `SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND n."scope" = $3 AND n."projectId" IS NOT DISTINCT FROM $4 AND lower(n."topic") = lower($5) AND n."status" <> 'proposed' ORDER BY (n."status" = 'kept') DESC, n."changedAt" DESC, n."id" LIMIT 100`,
        who.orgId, who.userId, n.scope, n.projectId, n.topic)
      return rows.map((r) => ({ id: r.id, text: r.text, quote: r.userId === who.userId ? r.quote : null, writtenBy: r.writtenBy ?? 'person', from: isoDay(r.trueFrom ?? r.createdAt), until: r.trueUntil ? isoDay(r.trueUntil) : null, state: r.status === 'kept' ? 'now' as const : r.endedBy ? 'ended' as const : 'corrected' as const }))
    })
  }

  /** What was true on a day. Null when nothing is known for it. */
  async asOf(who: Person, id: string, day: string): Promise<NoteVersion | null> {
    return (await this.history(who, id)).find((v) => v.state !== 'corrected' && v.from <= day && (v.until === null || day <= v.until)) ?? null
  }

  /** Give it to every job, or only when it fits. */
  async setAlways(who: Person, id: string, always: boolean): Promise<{ ok: true } | { ok: false; why: 'not-found' | 'no-room'; free?: number }> {
    const free = !always ? 0 : await this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE n."id" = $3 AND n."status" = 'kept' AND ${MINE}`, who.orgId, who.userId, id)
      return !n || n.always ? 0 : n.scope === 'me' ? overPins(q, who.orgId, who.userId, [id], n.topic.length + n.text.length) : n.scope === 'firm' ? overFirm(q, who.orgId, [id], n) : 0
    })
    if (free > 0) return { ok: false, why: 'no-room', free }
    return (await this.mark(who, id, `"always" = $4::boolean`, always)) ? { ok: true } : { ok: false, why: 'not-found' }
  }
  /** The person says a coworker used it wrongly. Twice, and it is no longer handed over at the start; it can still be looked up. */
  markWrong(who: Person, id: string): Promise<boolean> { return this.mark(who, id, `"wrong" = CASE WHEN $4::boolean THEN "wrong" + 1 ELSE 0 END`, true) }
  markRight(who: Person, id: string): Promise<boolean> { return this.mark(who, id, `"wrong" = CASE WHEN $4::boolean THEN "wrong" + 1 ELSE 0 END`, false) }

  private async mark(who: Person, id: string, set: string, value: boolean): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = 'fact' AND n."status" = 'kept' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n || !(await mayAccept(q, who, n.scope, n.projectId))) return false
      await q(`UPDATE "CoworkerNote" SET ${set} WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, n.userId, id, value)
      return true
    })
  }

  /** Old versions go after 30 days; notes of people who left, and of no use to anyone, go too. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerNote" WHERE "status" = 'old' AND "endedBy" IS NULL AND "changedAt" < $1::timestamptz`, new Date(this.now() - UNDO_DAYS * 86_400_000).toISOString()))
    // What was true until a day that has passed ends by itself. It can still be looked up, with its dates.
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerNote" SET "status" = 'old', "endedBy" = 'its-date', "changedAt" = $1::timestamptz WHERE "status" = 'kept' AND "trueUntil" < $2::date`, new Date(this.now()).toISOString(), dayOf(new Date(this.now()))))
    await this.cfg.db.tx(async (q) => {
      // Notes from before these were worked out.
      const rows = await q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "sound" IS NULL ORDER BY "id" LIMIT 500 FOR UPDATE SKIP LOCKED`)
      for (const n of rows) await q(`UPDATE "CoworkerNote" SET "sound" = $2, "area" = $3, "always" = "always" OR $4::boolean WHERE "id" = $1`, n.id, soundOf(`${n.topic} ${n.useWhen ?? ''} ${n.text}`), areaNow(n), n.kind === 'fact' && n.scope !== 'firm' && !n.fromOutside && n.jobId === null && isRule(n.text))
    })
  }
}

/** The words themselves stay out of the record while only their person knows them: admins can read the record. */
export const inRecord = (n: Pick<NoteDb, 'scope' | 'topic' | 'status' | 'passedOn'>): string => (n.scope === 'me' || (n.status === 'proposed' && !n.passedOn) ? 'own memory' : `${n.scope}: ${n.topic}`)

export async function mayAccept(q: Query, who: Person, scope: Scope, projectId: string | null): Promise<boolean> {
  if (scope === 'me') return true // MINE already allows only their own
  return scope === 'firm' ? isAdmin(q, who) : projectId !== null && leads(q, who, projectId)
}
export async function learnOn(q: Query, who: Person): Promise<boolean> {
  const [p] = await q<{ on: boolean }>(`SELECT "memoryOn" AND "learnOn" AS on FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
  return p?.on ?? true
}
export async function memoryOn(q: Query, who: Person): Promise<boolean> {
  const [p] = await q<{ memoryOn: boolean }>(`SELECT "memoryOn" FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
  return p?.memoryOn ?? true
}

/** What the person typed in this job, with when. Only that can bring back what they had forgotten. */
async function typedIn(q: Query, who: Person & { jobId: string }): Promise<Array<{ text: string; at: Date }>> {
  return (await saidIn(q, who.orgId, who.userId, who.jobId)).flatMap((m) => m.typed.map((text) => ({ text, at: m.at })))
}

/** The coworker a rule is for: one of Forge's, or for the person's own rules one they made. */
async function oneCoworker(q: Query, who: Person, scope: Scope, id: string): Promise<{ id: string; mark: string } | null> {
  const name = findCoworker(id)?.name ?? (scope !== 'me' ? undefined : (await q<{ name: string }>(`SELECT "name" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "removedAt" IS NULL`, who.orgId, who.userId, id))[0]?.name)
  return name ? { id, mark: ` (only ${name})` } : null
}

const isoDay = (d: Date): string => dayOf(d)
/** Notes from before areas were worked out get theirs when they are read. */
export const areaNow = (n: Pick<NoteDb, 'area' | 'sound' | 'topic' | 'text'>): Area => (n.sound === null ? areaOf(`${n.topic} ${n.text}`) : n.area)
const more = (n: NoteDb): Pick<NoteView, 'always' | 'area' | 'writtenBy' | 'quote' | 'saidAt' | 'trueFrom' | 'trueUntil' | 'used' | 'usedAt' | 'wrong' | 'phrases' | 'onlyFor' | 'said'> => ({
  always: n.always, area: areaNow(n), writtenBy: n.writtenBy ?? 'person', quote: n.quote, saidAt: n.saidAt ?? n.changedAt, trueFrom: n.trueFrom && isoDay(n.trueFrom), trueUntil: n.trueUntil && isoDay(n.trueUntil), used: n.used, usedAt: n.usedAt, wrong: n.wrong, phrases: n.phrases, onlyFor: n.onlyFor, said: 1 + n.saidIn.length,
})
