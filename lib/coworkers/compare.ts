/**
 * One question to two models, side by side (M12). Each side is a small job of its own that only reads and writes text, so the
 * content rule, the money limits and the record hold as for all work. The person says which answer is better; an admin sees
 * how often each model won, never the questions.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { labelRank } from './labels'
import { listModels } from './model-list'
import { WHY_NOT, whyNotModel, type ModelNo } from './model-rule'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import type { Stands } from './stand-still'
import { isAdmin } from './staff'
import { labelAtStart } from './start'
import { stopTree } from './stop'
import { FINISHED } from './wake'

/** Nobody can start a job with this one, and it is on no list. */
export const COMPARER = 'forge-compare'
export const COMPARE_RULES = 'You answer one question. Another model answers the same one, and the person compares the two. You can only read and write text: nothing is sent, saved or changed. Give the finished answer or draft, without talk about how you made it.'
/** What it may use. Of these only the actions that read (see assemble.ts). */
export const COMPARE_TOOLS: readonly string[] = ['web.*', 'math.*', 'bylaws.search', 'results.*']

const HOURS = 6
const STEPS = 20
const MOST_OPEN = 2
const MOST_SHOWN = 20
const RUPEE = 1_000_000

export type Pick = 'left' | 'right' | 'same'
export interface CompareSide { modelId: string; name: string; inside: boolean; state: 'working' | 'done' | 'stopped'; answer: string | null; /** Why there is no answer. */ words: string | null; rupees: number; seconds: number | null }
export interface CompareView { id: string; question: string; at: Date; left: CompareSide; right: CompareSide; pick: Pick | null }
export interface CompareCount { a: { id: string; name: string; won: number }; b: { id: string; name: string; won: number }; same: number }
export type CompareFailure = 'empty' | 'same-model' | 'too-many-open' | 'not-found' | 'not-finished' | 'no-such-model' | ModelNo
export type CompareAnswer = { ok: true; id: string } | { ok: false; why: CompareFailure; /** The one that may not be used. */ modelId?: string; words?: string }

interface Row { id: string; organizationId: string; userId: string; question: string; leftModel: string; rightModel: string; leftJob: string; rightJob: string; pick: Pick | null; at: Date }
interface Side { id: string; status: string; answer: string | null; statusReason: string | null; stands: Stands | null; createdAt: Date; updatedAt: Date; micros: bigint }

export class Compares {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  ask(who: Person, a: { question: string; left: string; right: string }): Promise<CompareAnswer> {
    return this.cfg.db.tx(async (q): Promise<CompareAnswer> => {
      const question = a.question.trim()
      if (question === '' || question.length > 8000) return { ok: false, why: 'empty' }
      if (a.left === a.right) return { ok: false, why: 'same-model' }
      // The same lock as a new job takes: two presses at once count one after the other.
      await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      const open = await q(`SELECT 1 AS x FROM "CoworkerCompare" c WHERE c."organizationId" = $1 AND c."userId" = $2 AND EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (c."leftJob", c."rightJob") AND j."status" IN ('queued','working'))`, who.orgId, who.userId)
      if (open.length >= MOST_OPEN) return { ok: false, why: 'too-many-open' }
      const label = labelAtStart(question, false, null)
      const models = await listModels(q, who)
      for (const id of [a.left, a.right]) {
        const m = models.find((x) => x.id === id)
        const no = m ? whyNotModel(m, { label, needs: ['tools'] }) : 'no-such-model'
        if (no) return { ok: false, why: no, modelId: id, ...(no === 'no-such-model' ? {} : { words: WHY_NOT[no] }) }
      }
      const at = new Date(this.now())
      const id = randomUUID()
      const [left, right] = [await this.side(q, who, id, question, a.left, labelRank(label), at), await this.side(q, who, id, question, a.right, labelRank(label), at)]
      await q(`INSERT INTO "CoworkerCompare" ("id","organizationId","userId","question","leftModel","rightModel","leftJob","rightJob","at") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)`, id, who.orgId, who.userId, question, a.left, a.right, left, right, at.toISOString())
      return { ok: true, id }
    })
  }
  /** `checkId` keeps it out of the person's list of jobs. It has a title already, so no model is asked for one. */
  private async side(q: Query, who: Person, compareId: string, question: string, modelId: string, label: number, at: Date): Promise<string> {
    const id = randomUUID()
    await q(
      `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","modelBy","label","createdAt","updatedAt","deadlineAt","maxSteps","checkId","title","titleBy")
       VALUES ($1,$2,$3,$4,$5,'queued',$6,'job',$7::smallint,$8::timestamptz,$8::timestamptz,$9::timestamptz,$10::int,$11,'Compare','person')`,
      id, who.orgId, who.userId, COMPARER, question, modelId, label, at.toISOString(), new Date(at.getTime() + HOURS * 3_600_000).toISOString(), STEPS, compareId)
    await appendRecord(q, { orgId: who.orgId, event: 'compare-started', jobId: id, actorId: who.userId, summary: modelId }, at)
    return id
  }

  view(who: Person, id: string): Promise<CompareView | null> {
    return this.cfg.db.tx(async (q) => { const c = await mine(q, who, id); return c && (await show(q, [c]))[0]! })
  }
  list(who: Person): Promise<CompareView[]> {
    return this.cfg.db.tx(async (q) => show(q, await q<Row>(`SELECT * FROM "CoworkerCompare" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "at" DESC, "id" LIMIT ${MOST_SHOWN}`, who.orgId, who.userId)))
  }

  /** Only once both have answered. It can be changed; the last word counts. */
  pick(who: Person, id: string, pick: Pick): Promise<{ ok: true } | { ok: false; why: CompareFailure }> {
    return this.cfg.db.tx(async (q) => {
      const c = await mine(q, who, id)
      if (!c) return { ok: false as const, why: 'not-found' as const }
      const [v] = await show(q, [c])
      if (v!.left.state !== 'done' || v!.right.state !== 'done') return { ok: false as const, why: 'not-finished' as const }
      await q(`UPDATE "CoworkerCompare" SET "pick" = $2, "pickedAt" = $3::timestamptz WHERE "id" = $1`, c.id, pick, new Date(this.now()).toISOString())
      return { ok: true as const }
    })
  }
  stop(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const c = await mine(q, who, id)
      for (const j of c ? [c.leftJob, c.rightJob].sort() : []) await stopTree(q, who.orgId, j, { reason: 'You stopped it.', by: who.userId, now: new Date(this.now()), ownerId: who.userId })
      return c !== null
    })
  }

  /** How often each model of a pair won in this firm. Null for anyone who is not an admin. */
  counts(who: Person): Promise<CompareCount[] | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const rows = await q<{ a: string; b: string; aWon: number; bWon: number; same: number }>(
        `SELECT "a", "b", (count(*) FILTER (WHERE "won" = "a"))::int AS "aWon", (count(*) FILTER (WHERE "won" = "b"))::int AS "bWon", (count(*) FILTER (WHERE "won" IS NULL))::int AS "same"
         FROM (SELECT LEAST("leftModel","rightModel") AS "a", GREATEST("leftModel","rightModel") AS "b", CASE "pick" WHEN 'left' THEN "leftModel" WHEN 'right' THEN "rightModel" END AS "won" FROM "CoworkerCompare" WHERE "organizationId" = $1 AND "pick" IS NOT NULL) x
         GROUP BY 1, 2 ORDER BY count(*) DESC, 1, 2 LIMIT 100`, who.orgId)
      const names = await namesOf(q, who.orgId, rows.flatMap((r) => [r.a, r.b]))
      return rows.map((r) => ({ a: { id: r.a, name: names.get(r.a)?.name ?? r.a, won: r.aWon }, b: { id: r.b, name: names.get(r.b)?.name ?? r.b, won: r.bWon }, same: r.same }))
    })
  }
}

const mine = async (q: Query, who: Person, id: string): Promise<Row | null> =>
  (await q<Row>(`SELECT * FROM "CoworkerCompare" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, id, who.orgId, who.userId))[0] ?? null
async function namesOf(q: Query, orgId: string, ids: readonly string[]): Promise<Map<string, { name: string; inside: boolean }>> {
  const rows = await q<{ id: string; name: string; inside: boolean }>(`SELECT DISTINCT ON ("id") "id","name","isPrivate" AS "inside" FROM "CoworkerModel" WHERE "id" = ANY($2::text[]) AND "organizationId" IN ($1, '*') ORDER BY "id", ("organizationId" = $1) DESC`, orgId, [...new Set(ids)])
  return new Map(rows.map((r) => [r.id, r]))
}

async function show(q: Query, all: readonly Row[]): Promise<CompareView[]> {
  if (all.length === 0) return []
  const org = all[0]!.organizationId
  const jobs = new Map((await q<Side>(
    `SELECT j."id", j."status", j."answer", j."statusReason", j."stands", j."createdAt", j."updatedAt", COALESCE((SELECT sum(COALESCE(m."costMicros", m."reservedMicros")) FROM "CoworkerModelCall" m WHERE m."organizationId" = $1 AND m."jobId" = j."id"), 0)::bigint AS "micros"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = ANY($2::text[])`, org, all.flatMap((c) => [c.leftJob, c.rightJob]))).map((j) => [j.id, j]))
  const names = await namesOf(q, org, all.flatMap((c) => [c.leftModel, c.rightModel]))
  const side = (modelId: string, jobId: string): CompareSide => {
    const j = jobs.get(jobId)
    const m = names.get(modelId)
    const state = j?.status === 'done' && j.answer ? 'done' : !j || FINISHED.includes(j.status) || j.status === 'waiting' ? 'stopped' : 'working'
    return {
      modelId, name: m?.name ?? 'A model that is gone', inside: m?.inside ?? false, state, answer: state === 'done' ? j!.answer : null, words: state === 'stopped' ? whyStopped(j) : j?.statusReason === 'waiting-for-model' ? 'It does not answer just now. It is asked again by itself.' : null,
      rupees: Math.round(Number(j?.micros ?? 0) / (RUPEE / 100)) / 100, seconds: state === 'done' ? Math.max(0, Math.round((j!.updatedAt.getTime() - j!.createdAt.getTime()) / 1000)) : null,
    }
  }
  return all.map((c) => ({ id: c.id, question: c.question, at: c.at, left: side(c.leftModel, c.leftJob), right: side(c.rightModel, c.rightJob), pick: c.pick }))
}

function whyStopped(j: Side | undefined): string {
  if (j?.stands?.why === 'money') return 'No answer: the money for outside models is used up.'
  if (j?.stands?.why === 'model') return `No answer. ${WHY_NOT[j.stands.no]}`
  return j?.statusReason ?? 'No answer.'
}
