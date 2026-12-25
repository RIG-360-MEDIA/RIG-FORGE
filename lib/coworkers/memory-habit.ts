/**
 * Learning from how the person has drafts changed (M10). When they say no to a draft and take a later one, or change its words on the card, code compares
 * the two. The same kind of change in two finished drafts becomes one question with the rule in plain words; nothing is
 * a rule before they press yes, and a no is final.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { mayLearn } from './memory-forget'
import { changesBetween, type Change, type HabitKind } from './memory-changes'
import { learnOn, mayAccept, type NoteFailure, type Notes } from './notes'
import type { Person } from './passkeys'
import { shareWord } from './memory-near'
import { apart, markDrafts, type EndedDraft } from './memory-trust'

/** The tools whose text is written in the person's name, and what the person calls it. */
const PLACES: Readonly<Record<string, string>> = { mail: 'emails', mailbox: 'emails', social: 'posts', drive: 'documents', onedrive: 'documents', docs: 'documents', chats: 'messages' }
const MOST_SHOWN = 3
/** Asked after the second time: once may be a mood. */
const TIMES = 2

interface HabitDb { id: string; organizationId: string; userId: string; kind: HabitKind; place: string; before: string; after: string; status: 'seen' | 'yes' | 'no'; drafts: string[]; jobId: string; projectId: string | null }
export interface HabitAsk {
  id: string
  /** 'Two times you had "Dear Sir" changed to "Namaste" in emails. Always do this?' */
  question: string
  /** What would be remembered, word for word. */
  rule: string
  /** The last job it was seen in, so the question can stand under it. */
  jobId: string
  /** Set when "Only for this project" can be offered. */
  project: { id: string; name: string } | null
}
export type HabitAnswer = 'yes' | 'no' | 'project'

const q2 = (s: string): string => `"${s}"`
const SAID: Record<HabitKind, (c: Change, place: string) => { did: string; topic: string; rule: string }> = {
  greeting: (c, p) => ({ did: c.after ? (c.before ? `the greeting ${q2(c.before)} changed to ${q2(c.after)}` : `the greeting ${q2(c.after)} added`) : `the greeting ${q2(c.before)} taken out`, topic: `Greeting in ${p}`, rule: c.after ? `Begin ${p} with ${q2(c.after)}${c.before ? `, not with ${q2(c.before)}` : ''}.` : `Begin ${p} without a greeting.` }),
  ending: (c, p) => ({ did: c.after ? (c.before ? `the ending ${q2(c.before)} changed to ${q2(c.after)}` : `the ending ${q2(c.after)} added`) : `the ending ${q2(c.before)} taken out`, topic: `Ending of ${p}`, rule: c.after ? `End ${p} with ${q2(c.after)}${c.before ? `, not with ${q2(c.before)}` : ''}.` : `End ${p} without ${q2(c.before)}.` }),
  length: (c, p) => ({ did: c.after === 'short' ? 'the text made much shorter' : 'the text made much longer', topic: `Length of ${p}`, rule: c.after === 'short' ? `Keep ${p} short: only what is needed.` : `Write ${p} in full, with the details.` }),
  language: (c, p) => ({ did: `the language changed to ${c.after}`, topic: `Language of ${p}`, rule: `Write ${p} in ${c.after}.` }),
  sums: (c, p) => ({ did: `sums written ${c.after}, not ${c.before}`, topic: `Sums in ${p}`, rule: `In ${p}, write sums ${c.after}, not ${c.before}.` }),
  order: (_c, p) => ({ did: 'the figures put first', topic: `Order in ${p}`, rule: `In ${p}, put the figures and dates first.` }),
  word: (c, p) => ({ did: `the word ${q2(c.before)} changed to ${q2(c.after)}`, topic: `Word in ${p}: ${c.before}`, rule: `In ${p}, write ${q2(c.after)}, not ${q2(c.before)}.` }),
}
const sameKey = (c: Change): string => (c.kind === 'word' ? `${c.before}>${c.after}` : c.after)

/** Finished jobs that were not looked at since they ended. Returns how many. */
export async function findHabits(db: CoworkerDb, now: Date, most = 20): Promise<number> {
  return db.tx(async (q) => {
    const jobs = await q<{ id: string; organizationId: string; userId: string; projectId: string | null }>(
      `SELECT c."jobId" AS id, c."organizationId", c."userId", c."projectId" FROM "CoworkerJobCard" c WHERE (c."habitsAt" IS NULL OR c."habitsAt" < c."endedAt")
         AND NOT EXISTS (SELECT 1 FROM "CoworkerForgetJob" f WHERE f."jobId" = c."jobId") ORDER BY c."endedAt" LIMIT $1::int FOR UPDATE OF c SKIP LOCKED`, most)
    for (const j of jobs) {
      const who = { orgId: j.organizationId, userId: j.userId }
      if (await learnOn(q, who)) {
        const { changed, ended } = await draftsOf(q, j)
        for (const d of changed) await record(q, j, d, now)
        await markDrafts(q, who, ended, now)
      }
      await q(`UPDATE "CoworkerJobCard" SET "habitsAt" = "endedAt" WHERE "organizationId" = $1 AND "jobId" = $2`, j.organizationId, j.id)
    }
    return jobs.length
  })
}

interface Draft { id: string; place: string; before: string; after: string }
interface Act { id: string; jobId: string; coworkerId: string; tool: string; action: string; status: 'rejected' | 'done'; text: string; to: string | null; /** What stood there before the person wrote in it themselves. */ was: string | null }
/** The words the coworker asked with, before the person changed them on the card, once or more often. */
const WAS = `(WITH RECURSIVE w AS (SELECT o."id", o."insteadOf", o."args", 1 AS n FROM "CoworkerAction" o WHERE o."organizationId" = $1 AND o."id" = "CoworkerAction"."insteadOf" AND o."wipedAt" IS NULL
  UNION ALL SELECT o."id", o."insteadOf", o."args", w.n + 1 FROM "CoworkerAction" o JOIN w ON o."id" = w."insteadOf" WHERE o."organizationId" = $1 AND o."wipedAt" IS NULL AND w.n < 50) SELECT w."args"->>'text' FROM w ORDER BY w.n DESC LIMIT 1)`

/** The first version they said no to, or wrote in, beside the one they took; and how each draft ended. */
async function draftsOf(q: Query, j: { id: string; organizationId: string }): Promise<{ changed: Draft[]; ended: EndedDraft[] }> {
  const acts = await q<Act>(
    `WITH RECURSIVE t AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT "id","jobId",(SELECT w."coworkerId" FROM "CoworkerJob" w WHERE w."organizationId" = $1 AND w."id" = "CoworkerAction"."jobId") AS "coworkerId","tool","action","status","args"->>'text' AS text, COALESCE("args"->>'to', "args"#>>'{account,id}') AS to, ${WAS} AS was FROM "CoworkerAction"
     WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM t) AND "status" IN ('rejected','done') AND "risk" IN ('C','S') AND "tool" = ANY($3::text[]) AND "wipedAt" IS NULL AND length(COALESCE("args"->>'text','')) BETWEEN 1 AND 20000 ORDER BY "createdAt",length("requestKey"),"requestKey" LIMIT 500`,
    j.organizationId, j.id, Object.keys(PLACES))
  const [changed, ended]: [Draft[], EndedDraft[]] = [[], []]
  const end = (a: Act, how: EndedDraft['how']): void => { ended.push({ actionId: a.id, coworkerId: a.coworkerId, place: PLACES[a.tool]!, how }) }
  const open = new Map<string, Act[]>()
  for (const a of acts) {
    const key = `${a.jobId}\n${a.tool}\n${a.action}`
    const waiting = open.get(key) ?? []
    if (a.status === 'rejected') { open.set(key, [...waiting, { ...a, text: a.was || a.text }]); continue }
    // Another letter is no new version of this one.
    const refused = waiting.find((r) => (r.to !== null && r.to === a.to) || shareWord(r.text, a.text))
    const first = refused ?? (a.was ? { text: a.was } : null)
    if (first) changed.push({ id: a.id, place: PLACES[a.tool]!, before: first.text, after: a.text })
    if (!refused && waiting.length > 0) end(waiting.at(-1)!, 'not-used')
    const far = first ? apart(first.text, a.text) : 'as-written'
    end(a, first && far === 'as-written' ? 'small' : far)
    open.set(key, [])
  }
  for (const w of open.values()) if (w.length > 0) end(w.at(-1)!, 'not-used')
  // Looked at again after the job went on: what was not used before may be the first version of one that is.
  await q(`DELETE FROM "CoworkerDraftMark" WHERE "organizationId" = $1 AND "actionId" = ANY($2::text[])`, j.organizationId, acts.map((x) => x.id))
  return { changed, ended }
}

async function record(q: Query, j: { id: string; organizationId: string; userId: string; projectId: string | null }, d: Draft, now: Date): Promise<void> {
  const who = { orgId: j.organizationId, userId: j.userId }
  for (const c of changesBetween(d.before, d.after)) {
    const said = SAID[c.kind](c, d.place)
    // What was forgotten does not come back by way of a draft.
    if (c.kind === 'word' && (await mayLearn(q, who, { scope: 'me', projectId: null, topic: said.topic, text: said.rule, typed: [] })) !== 'yes') continue
    // The other way round this time: then it is no habit, and the count begins again.
    await q(`DELETE FROM "CoworkerHabit" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3 AND "place" = $4 AND "status" = 'seen' AND ("same" <> $5 AND ($3 <> 'word' OR "same" = $6))`, who.orgId, who.userId, c.kind, d.place, sameKey(c), `${c.after}>${c.before}`)
    await q(
      `INSERT INTO "CoworkerHabit" ("id","organizationId","userId","kind","place","before","after","same","drafts","jobId","projectId","at") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,ARRAY[$9::text],$10,$11,$12::timestamptz)
       ON CONFLICT ("organizationId","userId","kind","place","same") DO UPDATE SET "before" = EXCLUDED."before", "jobId" = EXCLUDED."jobId", "at" = EXCLUDED."at",
         "drafts" = CASE WHEN $9 = ANY("CoworkerHabit"."drafts") THEN "CoworkerHabit"."drafts" ELSE "CoworkerHabit"."drafts" || $9::text END,
         "projectId" = CASE WHEN "CoworkerHabit"."projectId" = EXCLUDED."projectId" THEN EXCLUDED."projectId" END`,
      randomUUID(), who.orgId, who.userId, c.kind, d.place, c.before, c.after, sameKey(c), d.id, j.id, j.projectId, now.toISOString())
  }
}

/** The questions for the page, and the person's answer. */
export class Habits {
  constructor(private readonly cfg: { db: CoworkerDb; notes: Notes }) {}

  async list(who: Person): Promise<HabitAsk[]> {
    return this.cfg.db.tx(async (q) => {
      if (!(await learnOn(q, who))) return []
      const rows = await q<HabitDb & { projectName: string | null }>(
        `SELECT h.*, p."name" AS "projectName" FROM "CoworkerHabit" h LEFT JOIN "Project" p ON p."id" = h."projectId" AND p."organizationId" = h."organizationId"
         WHERE h."organizationId" = $1 AND h."userId" = $2 AND h."status" = 'seen' AND cardinality(h."drafts") >= ${TIMES} ORDER BY h."at", h."id" LIMIT ${MOST_SHOWN}`, who.orgId, who.userId)
      const out: HabitAsk[] = []
      for (const h of rows) {
        const said = SAID[h.kind](h, h.place)
        // A rule for a project counts for everybody in it, so only who leads it can make one.
        const may = h.projectId !== null && h.projectName !== null && (await mayAccept(q, who, 'project', h.projectId))
        out.push({ id: h.id, jobId: h.jobId, rule: said.rule, question: `${h.drafts.length === 2 ? 'Two' : h.drafts.length} times you had ${said.did} in ${h.place}. Always do this?`, project: may ? { id: h.projectId!, name: h.projectName! } : null })
      }
      return out
    })
  }

  async answer(who: Person, id: string, how: HabitAnswer): Promise<{ ok: true } | { ok: false; why: NoteFailure; free?: number }> {
    const [h] = await this.cfg.db.tx((q) => q<HabitDb>(`UPDATE "CoworkerHabit" SET "status" = $4 WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" = 'seen' AND cardinality("drafts") >= ${TIMES} RETURNING *`, who.orgId, who.userId, id, how === 'no' ? 'no' : 'yes'))
    if (!h) return { ok: false, why: 'not-found' }
    if (how === 'no') return { ok: true }
    const said = SAID[h.kind](h, h.place)
    const r = await this.cfg.notes.write(who, { scope: how === 'project' ? 'project' : 'me', projectId: how === 'project' ? h.projectId : null, topic: said.topic, text: said.rule, always: true })
    if (r.ok) return { ok: true }
    // Not kept, so it is still open: the person makes room and presses again.
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerHabit" SET "status" = 'seen' WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, id))
    return { ok: false, why: r.why, ...(r.free === undefined ? {} : { free: r.free }) }
  }
}
