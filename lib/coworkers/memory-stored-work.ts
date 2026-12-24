/**
 * Forgetting in skills, learned documents, work that goes on by itself, boards, reminders with dates, cards, comparisons
 * and side questions. The rules are those of memory-stored.ts: what belongs to a job goes with it, what the person made
 * is told to them. A card and the notes of a repeating job are read by nobody who has to read them twice, so they are
 * cleaned at once: else the next run would be told again what was forgotten.
 */
import type { Query } from './db'
import type { Marks } from './memory-stored'
import { same, wipeAny, wipeText, type Sum, type Trace } from './memory-trace'

type Who = { orgId: string; userId: string }
const taken = (v: string | null, t: readonly Trace[], sum: Sum): string | null => (v === null ? null : wipeText(v, t, sum))

/** The tables of the page part. They are asked for, because this part can be there without them. */
export async function pageTables(q: Query): Promise<{ aside: boolean; mark: boolean; version: boolean }> {
  const [r] = await q<{ aside: boolean; mark: boolean; version: boolean }>(`SELECT to_regclass('"CoworkerAside"') IS NOT NULL AS aside, to_regclass('"CoworkerMark"') IS NOT NULL AS mark, to_regclass('"CoworkerMateVersion"') IS NOT NULL AS version`)
  return r!
}

// --- with a job --------------------------------------------------------------------------------------------------------

interface Card { id: string; source: string; sourceLine: string | null; title: string; why: string; body: unknown; words: string | null; createdAt: Date }
const CARD = `SELECT "id","source","sourceLine","title","why","body","words","createdAt" FROM "CoworkerOffer"`
/** A card with a hole in it cannot be taken any more, so an open one is put away. */
async function wipeCard(q: Query, o: Card, t: readonly Trace[], sum: Sum, now: Date): Promise<void> {
  const had = [o.source, o.sourceLine, o.title, o.why, o.body, o.words]
  const next = [wipeText(o.source, t, sum) === o.source ? o.source : `gone:${o.id}`, taken(o.sourceLine, t, sum), wipeText(o.title, t, sum), wipeText(o.why, t, sum), wipeAny(o.body, t, sum, 'stored'), taken(o.words, t, sum)]
  if (same(had, next)) return
  await q(
    `UPDATE "CoworkerOffer" SET "source" = $2, "sourceLine" = $3, "title" = $4, "why" = $5, "body" = $6::jsonb, "words" = $7, "endedAt" = COALESCE("endedAt", $8::timestamptz), "status" = CASE WHEN "status" = 'open' THEN 'gone' ELSE "status" END WHERE "id" = $1`,
    o.id, next[0], next[1], next[2], next[3], JSON.stringify(next[4]), next[5], now.toISOString())
}

interface Handed { scheduleId: string; no: number; text: string; at: Date }
/** What one run wrote for the next. The newest of them stands in the repeating job itself too. */
async function wipeHanded(q: Query, orgId: string, n: Handed, t: readonly Trace[], sum: Sum): Promise<void> {
  const next = wipeText(n.text, t, sum)
  if (next === n.text) return
  await q(`UPDATE "CoworkerScheduleNotes" SET "text" = $4 WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "no" = $3::int`, orgId, n.scheduleId, n.no, next)
  await q(`UPDATE "CoworkerSchedule" SET "notes" = $4 WHERE "organizationId" = $1 AND "id" = $2 AND "notesNo" = $3::int`, orgId, n.scheduleId, n.no, next)
}

/** Everything of one job that has ended. */
export async function wipeWork(q: Query, orgId: string, jobId: string, m: Marks, now: Date): Promise<void> {
  for (const o of await q<Card>(`${CARD} WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) await wipeCard(q, o, m.own, m.sum, now)
  for (const n of await q<Handed>(`SELECT "scheduleId","no","text","at" FROM "CoworkerScheduleNotes" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) await wipeHanded(q, orgId, n, m.own, m.sum)
  /** `most`: the database takes no longer text there. */
  const one = async (table: string, column: string, most: number, rows: ReadonlyArray<{ id: string; text: string | null }>, key = 'id'): Promise<void> => {
    for (const r of rows) {
      const next = taken(r.text, m.own, m.sum)
      if (next !== r.text) await q(`UPDATE "${table}" SET "${column}" = $3 WHERE "organizationId" = $1 AND "${key}" = $2`, orgId, r.id, next!.slice(0, most))
    }
  }
  await one('CoworkerAgain', 'why', 10_000, await q(`SELECT "id", "why" AS text FROM "CoworkerAgain" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId))
  await one('CoworkerMoneyAsk', 'words', 500, await q(`SELECT "id", "words" AS text FROM "CoworkerMoneyAsk" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId))
  await one('CoworkerCompare', 'question', 8000, await q(`SELECT "id", "question" AS text FROM "CoworkerCompare" WHERE "organizationId" = $1 AND $2 IN ("leftJob", "rightJob")`, orgId, jobId))
  // What was told to RIG about this job, and why it was kept.
  await one('CoworkerHold', 'why', 300, await q(`SELECT "id", "why" AS text FROM "CoworkerHold" WHERE "organizationId" = $1 AND "scope" = 'job' AND "target" = $2`, orgId, jobId))
  await one('CoworkerProblem', 'reply', 2000, await q(`SELECT "id", "reply" AS text FROM "CoworkerProblem" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId))
  for (const p of await q<{ id: string; sent: unknown }>(`SELECT "id","sent" FROM "CoworkerProblem" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)) {
    const next = wipeAny(p.sent, m.own, m.sum, 'stored')
    if (!same(next, p.sent)) await q(`UPDATE "CoworkerProblem" SET "sent" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, orgId, p.id, JSON.stringify(next))
  }
  const page = await pageTables(q)
  if (page.aside) for (const c of ['question', 'answer']) await one('CoworkerAside', c, 1_000_000, await q(`SELECT "id", "${c}" AS text FROM "CoworkerAside" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId))
  if (page.mark) await one('CoworkerMark', 'words', 500, await q(`SELECT "messageId" AS id, "words" AS text FROM "CoworkerMark" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId), 'messageId')
}

/** Parts of the search for jobs that may hold it. $1 the firm, $2 the person. `has` looks for the words in a text. */
export const workIn = (has: (text: string) => string, page: { aside: boolean; mark: boolean }): string[] => [
  `SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND ${has(`concat_ws(' ', j."offered"::text, j."books"::text, j."registers"::text, j."standing"::text, j."handOn"::text)`)}`,
  `SELECT o."jobId" FROM "CoworkerOffer" o WHERE o."organizationId" = $1 AND o."userId" = $2 AND o."jobId" IS NOT NULL AND ${has(`concat_ws(' ', o."source", o."sourceLine", o."title", o."why", o."body"::text, o."words")`)}`,
  `SELECT n."jobId" FROM "CoworkerScheduleNotes" n JOIN "CoworkerSchedule" s ON s."id" = n."scheduleId" AND s."organizationId" = $1 AND s."userId" = $2 WHERE n."organizationId" = $1 AND n."jobId" IS NOT NULL AND ${has('n."text"')}`,
  `SELECT a."jobId" FROM "CoworkerAgain" a WHERE a."organizationId" = $1 AND a."userId" = $2 AND ${has('a."why"')}`,
  `SELECT a."jobId" FROM "CoworkerMoneyAsk" a WHERE a."organizationId" = $1 AND a."userId" = $2 AND ${has('a."words"')}`,
  `SELECT x.j FROM "CoworkerCompare" c CROSS JOIN LATERAL (VALUES (c."leftJob"), (c."rightJob")) x(j) WHERE c."organizationId" = $1 AND c."userId" = $2 AND ${has('c."question"')}`,
  `SELECT p."jobId" FROM "CoworkerProblem" p WHERE p."organizationId" = $1 AND p."userId" = $2 AND ${has(`concat_ws(' ', p."sent"::text, p."reply")`)}`,
  `SELECT h."target" FROM "CoworkerHold" h JOIN "CoworkerJob" j ON j."id" = h."target" AND j."organizationId" = $1 AND j."userId" = $2 WHERE h."organizationId" = $1 AND h."scope" = 'job' AND ${has('h."why"')}`,
  ...(page.aside ? [`SELECT a."jobId" FROM "CoworkerAside" a WHERE a."organizationId" = $1 AND a."userId" = $2 AND ${has(`concat_ws(' ', a."question", a."answer")`)}`] : []),
  ...(page.mark ? [`SELECT k."jobId" FROM "CoworkerMark" k WHERE k."organizationId" = $1 AND k."userId" = $2 AND ${has('k."words"')}`] : []),
]

// --- the person's own --------------------------------------------------------------------------------------------------

/** Open to the person, so they decide. $1 the firm, $2 the person, $3 the words. Of a long document only the pieces with one of the words are read. */
export const WORK_KEPT: readonly string[] = [
  `SELECT 'skill', k."id", COALESCE((SELECT v."name" FROM "CoworkerSkillVersion" v WHERE v."skillId" = k."id" ORDER BY v."no" DESC LIMIT 1), k."topic"),
     jsonb_build_array(k."topic", k."says", (SELECT jsonb_agg(jsonb_build_array(v."name", v."useWhen", v."steps", v."says", v."why")) FROM "CoworkerSkillVersion" v WHERE v."skillId" = k."id"), (SELECT jsonb_agg(f."name") FROM "CoworkerSkillFile" f WHERE f."skillId" = k."id"))
     FROM "CoworkerSkill" k WHERE k."organizationId" = $1 AND k."userId" = $2 AND k."scope" = 'me'`,
  `SELECT 'book', b."id", b."name", jsonb_build_array(b."name", b."useWhen", b."fileName", b."why", (SELECT jsonb_agg(jsonb_build_array(p."chapter", p."text", p."about", p."points")) FROM "CoworkerBookPart" p WHERE p."bookId" = b."id"
       AND EXISTS (SELECT 1 FROM (SELECT lower(concat_ws(' ', p."chapter", p."text", p."about", p."points"::text)) AS t OFFSET 0) x, unnest($3::text[]) w WHERE strpos(x.t, w) > 0)))
     FROM "CoworkerBook" b WHERE b."organizationId" = $1 AND b."userId" = $2`,
  // Of a list others work with too, only the rows this person had a hand in.
  `SELECT 'register', r."id", r."name", jsonb_build_array(r."name", r."columns",
       (SELECT jsonb_agg(jsonb_build_array(x."cells", x."source", x."changedSource")) FROM "CoworkerRegisterRow" x WHERE x."organizationId" = $1 AND x."registerId" = r."id" AND (r."scope" = 'me' OR $2 IN (x."byUserId", x."changedByUserId"))
         AND EXISTS (SELECT 1 FROM (SELECT lower(concat_ws(' ', x."cells"::text, x."source", x."changedSource")) AS t OFFSET 0) y, unnest($3::text[]) w WHERE strpos(y.t, w) > 0)),
       (SELECT jsonb_agg(jsonb_build_array(c."before", c."source")) FROM "CoworkerRegisterChange" c WHERE c."organizationId" = $1 AND c."registerId" = r."id" AND (r."scope" = 'me' OR c."byUserId" = $2)
         AND EXISTS (SELECT 1 FROM (SELECT lower(concat_ws(' ', c."before"::text, c."source")) AS t OFFSET 0) y, unnest($3::text[]) w WHERE strpos(y.t, w) > 0)))
     FROM "CoworkerRegister" r WHERE r."organizationId" = $1 AND (r."userId" = $2 OR (r."scope" <> 'me' AND EXISTS (SELECT 1 FROM "CoworkerRegisterChange" h WHERE h."organizationId" = $1 AND h."registerId" = r."id" AND h."byUserId" = $2)))`,
  `SELECT 'board', b."id", b."goal", jsonb_build_array(b."goal", b."doneWhen", (SELECT jsonb_agg(jsonb_build_array(c."title", c."task", c."why", c."note")) FROM "CoworkerBoardCard" c WHERE c."boardId" = b."id"))
     FROM "CoworkerBoard" b WHERE b."organizationId" = $1 AND b."userId" = $2 AND NOT b."state" IN ('done','stopped')`,
  `SELECT 'reminder', r."id", r."title", jsonb_build_array(r."title", r."draft", r."waitPerson", r."waitSubject", (SELECT jsonb_agg(jsonb_build_array(d."what", d."quote")) FROM "CoworkerReminderDate" d WHERE d."reminderId" = r."id"))
     FROM "CoworkerReminder" r WHERE r."organizationId" = $1 AND r."userId" = $2 AND EXISTS (SELECT 1 FROM "CoworkerReminderDate" d WHERE d."reminderId" = r."id" AND d."state" IN ('open','told'))`,
]

/** Over: nothing of it happens any more. */
export const WORK_OVER = {
  board: `SELECT "id" FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" IN ('done','stopped')`,
  reminder: `SELECT r."id" FROM "CoworkerReminder" r WHERE r."organizationId" = $1 AND r."userId" = $2 AND NOT EXISTS (SELECT 1 FROM "CoworkerReminderDate" d WHERE d."reminderId" = r."id" AND d."state" IN ('open','told'))`,
} as const

/** `over`: the ids of what has ended and was not looked at yet. */
export async function wipeWorkEnded(q: Query, who: Who, marks: (since: Date | null) => Marks, over: { boards: readonly string[]; reminders: readonly string[] }, now: Date): Promise<void> {
  const all = marks(null)
  const own = (v: string | null): string | null => taken(v, all.own, all.sum)
  for (const o of await q<Card>(`${CARD} WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)) { const m = marks(o.createdAt); await wipeCard(q, o, m.own, m.sum, now) }
  // What a run wrote, never what the person wrote there: that is theirs, and they are told.
  for (const n of await q<Handed>(`SELECT n."scheduleId", n."no", n."text", n."at" FROM "CoworkerScheduleNotes" n JOIN "CoworkerSchedule" s ON s."id" = n."scheduleId" AND s."organizationId" = $1 AND s."userId" = $2 WHERE n."organizationId" = $1 AND n."jobId" IS NOT NULL`, who.orgId, who.userId)) { const m = marks(n.at); await wipeHanded(q, who.orgId, n, m.own, m.sum) }
  // A try-out of a skill keeps the earlier requests it was tried on.
  for (const r of await q<{ id: string; chosen: unknown; at: Date }>(`SELECT "id","chosen","at" FROM "CoworkerSkillTrial" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)) {
    const m = marks(r.at)
    const next = wipeAny(r.chosen, m.own, m.sum, 'stored')
    if (!same(next, r.chosen)) await q(`UPDATE "CoworkerSkillTrial" SET "chosen" = $2::jsonb WHERE "id" = $1`, r.id, JSON.stringify(next))
  }
  for (const b of await q<{ id: string; goal: string; doneWhen: string | null }>(`SELECT "id","goal","doneWhen" FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, over.boards)) {
    await q(`UPDATE "CoworkerBoard" SET "goal" = $2, "doneWhen" = $3 WHERE "id" = $1`, b.id, own(b.goal), own(b.doneWhen))
    for (const c of await q<{ no: number; title: string; task: string; why: string | null; note: string | null }>(`SELECT "no","title","task","why","note" FROM "CoworkerBoardCard" WHERE "boardId" = $1`, b.id)) {
      const [had, next] = [[c.title, c.task, c.why, c.note], [c.title, c.task, c.why, c.note].map(own)]
      if (!same(had, next)) await q(`UPDATE "CoworkerBoardCard" SET "title" = $3, "task" = $4, "why" = $5, "note" = $6 WHERE "boardId" = $1 AND "no" = $2::int`, b.id, c.no, ...next)
    }
  }
  for (const r of await q<{ id: string; title: string; draft: string | null; waitPerson: string | null; waitSubject: string | null }>(`SELECT "id","title","draft","waitPerson","waitSubject" FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, over.reminders)) {
    await q(`UPDATE "CoworkerReminder" SET "title" = $2, "draft" = $3, "waitPerson" = $4, "waitSubject" = $5 WHERE "id" = $1`, r.id, own(r.title), own(r.draft), own(r.waitPerson), own(r.waitSubject))
    for (const d of await q<{ id: string; what: string; quote: string | null }>(`SELECT "id","what","quote" FROM "CoworkerReminderDate" WHERE "reminderId" = $1`, r.id)) await q(`UPDATE "CoworkerReminderDate" SET "what" = $2, "quote" = $3 WHERE "id" = $1`, d.id, own(d.what), own(d.quote))
  }
}

/** Older texts of a coworker the person made and has taken away. */
export async function wipeMateVersions(q: Query, orgId: string, mateId: string, m: Marks): Promise<void> {
  if (!(await pageTables(q)).version) return
  for (const v of await q<{ no: number; name: string; does: string; instructions: string }>(`SELECT "no","name","does","instructions" FROM "CoworkerMateVersion" WHERE "organizationId" = $1 AND "mateId" = $2`, orgId, mateId)) {
    const [had, next] = [[v.name, v.does, v.instructions], [v.name, v.does, v.instructions].map((x) => taken(x, m.own, m.sum))]
    if (!same(had, next)) await q(`UPDATE "CoworkerMateVersion" SET "name" = $4, "does" = $5, "instructions" = $6 WHERE "organizationId" = $1 AND "mateId" = $2 AND "no" = $3::int`, orgId, mateId, v.no, ...next)
  }
}
/** All that was ever written in the notes of a repeating job that has ended, by whom it may be. */
export async function wipeNotesOfRepeat(q: Query, orgId: string, scheduleId: string, m: Marks): Promise<void> {
  for (const n of await q<Handed>(`SELECT "scheduleId","no","text","at" FROM "CoworkerScheduleNotes" WHERE "organizationId" = $1 AND "scheduleId" = $2`, orgId, scheduleId)) await wipeHanded(q, orgId, n, m.own, m.sum)
}
