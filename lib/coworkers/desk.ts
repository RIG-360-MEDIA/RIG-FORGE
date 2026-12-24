/**
 * What the Coworkers page can do for the signed-in person: start a job, see their own jobs, stop one, and list
 * what is waiting for their yes. It runs in the web app, which has no tools and cannot carry anything out: the
 * separate worker does that, so a fault in one cannot act through the other.
 */
import { NOT_TAKEN_BACK, unreadAnswers } from './answer-back'
import { marksOf, type AnswerMark } from './answer-marks'
import { asidesOf, type AsideView } from './aside'
import { factsFor, type CardFacts } from './card-facts'
import type { CoworkerDb, Query } from './db'
import { busyMs, kindOf, planOf, worthSeeing, type CardKind, type Still } from './desk-view'
import { jobFiles, type FileView } from './files'
import type { ActionRow } from './gate'
import { computerOnCard } from './computers'
import { editableIn } from './edit-card'
import { limitsOf } from './limits'
import { namesFor } from './mates'
import { learnedIn, type LearnedView } from './learned'
import { isOff } from './off'
import type { Person } from './passkeys'
import type { Plan } from './plan'
import { quickReplies } from './replies'
import type { Fit } from './second-look'
import { previews, type Preview } from './shows'
import { SEEN, seenOf, type Seen } from './step-seen'
import { lineFor, standOf, type Stand } from './stand'
import type { CardNote } from './tools'
import { projectsOf, startJob, type StartInput, type StartResult } from './start'
import { stillFor, type StillJob } from './still'
import { answered, besideCalls, inOrder, newsForPerson, withoutTwice } from './talk-view'
import { teamOf, teamRows, type HelperQuestionView, type HelperView, type TeamStep } from './team-view'
import { firstWords } from './title'
import { UNDO_DAYS } from './undo'
import { actionName } from './visible'
import { STOPPED_BY_PERSON } from './stop'
import { CAN_CARRY_ON, isRecord } from './words'

/** `stand` and `line`: how it stands, decided in one place for the list, the count and the bell. `needs`: what the person has to do first. */
export interface JobLine { id: string; /** Short, for a list. */ title: string; goal: string; coworker: string; coworkerId: string; status: string; createdAt: Date; needsYes: number; needs: CardKind | null; stand: Stand; line: string }
/** `hasResult`: there is something to open under "See what came back". `words`: what the person wrote with their no. */
export interface StepView { id: string; /** Its place in the talk of the coworker. */ key: string; summary: string; status: string; reason: string | null; at: Date; coworker: string; coworkerId: string; tool: string; action: string; risk: string; hasResult: boolean; words: string | null; /** What the service said when it took it. */ proof: string | null; /** It can be taken back now. */ canUndo: boolean; undone: boolean; /** The step that took it back, when that can be turned round again. */ putBack: string | null; /** What it found that must be seen at once. */ seen: Seen | null }
export interface WaitingView {
  kind: CardKind
  /** What the program found out about it. Only for a yes. */
  facts: CardFacts | null
  id: string; hash: string; /** The job the person started, also when a helper asks. */ jobId: string; goal: string; /** Of the job, short. */ title: string; coworker: string; coworkerId: string; what: string; risk: string; at: Date
  /** Set when a helper does it: what the coworker asked for, in its words. `goal` is always the person's own. */
  task: string | null
  /** The same thing was already asked for, done, or may have been done, in this job. */
  repeat: boolean
  /** Something else was already asked for, to one of the same people, in this job. */
  samePerson: boolean
  /** What a separate look said about it, seeing only the person's words and this action. Never a reason to skip reading the card. */
  fit: Fit | null; fitWhy: string | null
  /** What code found out: a new address, a day that does not fit their words. Warnings come first. */
  notes: CardNote[]
  /** Figures and dates in it that stand in nothing that was read and that the person never wrote: worked out, or made up. */
  nowhere: string[]
  /** Pictures and lines of files of this job that a question shows. */
  shows: Preview[]
  /** Everything that will be used, in full. Nothing is shortened: a yes covers exactly this. */
  details: unknown
  /** Details whose words this person may change on the card. */
  mayEdit: string[]
  /** Details they changed already. */
  edited: string[]
  needsDevice: boolean; expiresAt: Date | null; askedBy: string
  /** The kind of tool, and on which of several computers it happens. */
  tool: string; action: string; computer: string | null
  /** The change that this card takes back, in one line. Null for everything else. */
  undo: string | null
  /** The card puts back what was taken back before. Then `undo` is the first change. */
  putsBack: boolean
  /** The colleague whose job it is. Null when it is the person's own. */
  colleague: string | null
}
/** `read` is false while the coworker has not reached the person's message yet. `beside`: written next to a step. `by`: a helper, when it was not the coworker of this job. */
export interface MessageView { id: string; role: 'person' | 'coworker' | 'note'; text: string; at: Date; read: boolean; beside: boolean; by: { id: string; name: string } | null; /** Nobody has read it yet, so the person may take it back. */ canTakeBack: boolean }
/** `limits`: what the person said must or must not be, word for word. They can take each one back. */
export interface JobView extends JobLine {
  /** The plan with its ticks, once the person agreed or was not asked. */
  plan: Plan | null
  planAt: Date | null
  team: HelperView[]
  /** What happens now, or why nothing moves. Null when it has ended. */
  still: Still | null
  /** It stopped by itself, or the person stopped it: why. Null once they said "Stop here". */
  ended: { why: string; byPerson: boolean } | null
  /** Real working time, the helpers' too. Waiting does not count. */
  workedMs: number
  /** What was remembered from this talk. */
  learned: LearnedView[]
  /** Questions beside the job, which the coworker never sees. */
  asides: AsideView[]
  /** Thumbs the person gave. The coworker never sees them. */
  marks: AnswerMark[]
  /** Short things the person may want to say next, under the last answer. */
  replies: string[]
  /** The model stays on our own machines, and one line why this one was taken. */
  modelInside: boolean
  modelWhy: string | null
  /** It ended at a limit, not at a fault: the person can let it go on. */
  canCarryOn: boolean
  /** What had to be so at the end, each with the `key` of the step that shows it. */
  shownBy: Array<{ what: string; step: string }>
  limits: Array<{ id: string; quote: string }>; files: FileView[]; messages: MessageView[]; reason: string | null; answer: string | null; model: string | null; steps: StepView[]; waiting: WaitingView[]; sawOutsideText: boolean }

class NoFiles extends Error {}

interface JobDb extends StillJob { title: string | null; endSeenAt: Date | null; goal: string; answer: string | null; modelWhy?: string | null; createdAt: Date; sawOutsideText: boolean; shownBy?: Array<{ what: string; step: string }> | null; lastWords?: string | null }
type WaitingDb = ActionRow & { goal: string; title: string | null; undoing: string | null; puttingBack: string | null; task: string | null; coworkerId: string; jobUserId: string; rootId: string; createdAt: Date }
interface StepDb { id: string; jobId: string; requestKey: string; tool: string; action: string; summary: string; status: string; reason: string | null; risk: string; words: string | null; createdAt: Date; finishedAt: Date | null; coworkerId: string; hasResult: boolean; args: unknown; result: unknown; seniorUserId: string | null; proof: string | null; undone: string | null; back: boolean; putBack: string | null; undoing: string | null; puttingBack: string | null; seen: unknown }

type NameOf = (id: string) => string
/** `cards`: what waits for this person in the job, oldest first. */
const line = (j: JobDb, nameOf: NameOf, cards: readonly WaitingDb[], other: boolean): JobLine => {
  const stand = standOf(j, cards.length > 0, cards.some((c) => c.undoes))
  const why = j.statusReason === 'waiting-for-model' && j.status === 'queued' ? 'away' : other ? 'other' : j.status === 'waiting' && j.statusReason === 'waiting-for-helper' ? 'helper' : null
  return {
    id: j.id, title: j.title ?? firstWords(j.goal), goal: j.goal, coworker: nameOf(j.coworkerId), coworkerId: j.coworkerId, status: j.status, createdAt: j.createdAt, needsYes: cards.length, needs: cards[0] ? kindOf(cards[0]) : null,
    stand, line: lineFor({ status: j.status, stand, why, lastWords: j.lastWords ?? j.answer }, cards[0] ?? null),
  }
}

/** This job and every helper under it. */
const TREE = `WITH RECURSIVE tree AS (
  SELECT "id","coworkerId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3
  UNION SELECT c."id", c."coworkerId" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1 AND NOT c."quiet")`

export class Desk {
  private readonly now: () => number

  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {
    this.now = cfg.now ?? Date.now
  }

  async models(orgId: string): Promise<Array<{ id: string; name: string; private: boolean }>> {
    const rows = await this.cfg.db.tx((q) =>
      q<{ id: string; name: string; isPrivate: boolean }>(`SELECT "id","name","isPrivate" FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "enabled" ORDER BY "isPrivate" DESC, "name"`, orgId),
    )
    return rows.map((m) => ({ id: m.id, name: m.name, private: m.isPrivate }))
  }

  async start(who: Person, input: Omit<StartInput, 'turn'>): Promise<StartResult | { ok: false; why: 'switched-off' }> {
    return this.cfg.db.tx<StartResult | { ok: false; why: 'switched-off' }>(async (q) => {
      if (await isOff(q, who.orgId, input.coworkerId, who.userId)) return { ok: false, why: 'switched-off' }
      const r = await startJob(q, who, input, new Date(this.now()))
      if (!r.ok && r.why === 'files-not-found') throw new NoFiles() // takes the new job back
      return r
    }).catch((e: unknown) => { if (e instanceof NoFiles) return { ok: false, why: 'files-not-found' as const }; throw e })
  }

  projects(who: Person): Promise<Array<{ id: string; name: string }>> {
    return this.cfg.db.tx((q) => projectsOf(q, who))
  }

  async jobs(who: Person): Promise<JobLine[]> {
    return this.cfg.db.tx(async (q) => {
      const nameOf = await namesFor(q, who.orgId)
      const rows = await q<JobDb>(
        `SELECT j.*, (SELECT right(m."text", 4000) FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'coworker' ORDER BY m."seq" DESC LIMIT 1) AS "lastWords"
         FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."parentJobId" IS NULL AND j."checkId" IS NULL ORDER BY j."createdAt" DESC LIMIT 50`,
        who.orgId, who.userId,
      )
      const cards = await waitingRows(q, who, null)
      const others = await forOthers(q, who)
      return rows.map((j) => line(j, nameOf, cards.filter((c) => c.rootId === j.id), others.has(j.id)))
    })
  }

  /** Only the person who started it sees a job. */
  async job(who: Person, id: string): Promise<JobView | null> {
    return this.cfg.db.tx(async (q) => {
      const [j] = await q<JobDb & { modelName: string | null; inside: boolean | null }>(`SELECT j.*, m."name" AS "modelName", m."isPrivate" AS inside FROM "CoworkerJob" j LEFT JOIN LATERAL (SELECT x."name", x."isPrivate" FROM "CoworkerModel" x WHERE x."id" = j."modelId" AND x."organizationId" IN ($1, '*') ORDER BY (x."organizationId" = $1) DESC LIMIT 1) m ON true WHERE j."organizationId" = $1 AND j."id" = $2 AND j."userId" = $3 AND j."parentJobId" IS NULL`, who.orgId, id, who.userId)
      if (!j) return null
      const nameOf = await namesFor(q, who.orgId)
      const rows = await stepRows(q, who, id, this.now())
      const steps = rows.map((s) => stepView(s, nameOf))
      const waiting = await waitingRows(q, who, id)
      const files = await jobFiles(q, who.orgId, id)
      const team = teamOf(await teamRows(q, who, id), steps, helperQuestions(rows), nameOf)
      const plans = rows.filter((s) => s.jobId === id && s.tool === 'plan' && s.status === 'done')
      // The job goes on while a card to take something back is open.
      const mine = waiting.filter((a) => !a.undoes).map(kindOf)
      const other = (await forOthers(q, who)).get(id) ?? null
      const messages = withUnread(await talk(q, who.orgId, id, rows, nameOf), await unreadAnswers(q, who, id))
      return {
        ...line(j, nameOf, waiting, other !== null), reason: j.statusReason, answer: j.answer, model: j.modelName ?? j.modelId, modelInside: j.inside === true, modelWhy: j.modelWhy ?? null, sawOutsideText: j.sawOutsideText,
        files, limits: await limitsOf(q, who.orgId, id), messages, marks: await marksOf(q, who, id), replies: await quickReplies(q, who.orgId, id, ['done', 'stopped'].includes(j.status) && messages.at(-1)?.role === 'coworker'),
        canCarryOn: j.status === 'stopped' && CAN_CARRY_ON.includes(j.statusReason ?? ''), shownBy: j.shownBy ?? [],
        ended: endOf(j), workedMs: await worked(q, who, id), learned: await learnedIn(q, who, id), asides: await asidesOf(q, who, id), plan: planOf(plans), planAt: plans.findLast((s) => s.action === 'set')?.createdAt ?? null, team,
        still: await stillFor(q, who, j, { steps, helpers: team, mine, other, files, now: new Date(this.now()) }),
        waiting: await cards(q, who, waiting, nameOf, files),
        steps: steps.filter((s) => s.jobId === id && worthSeeing(s)).map(({ jobId: _j, args: _g, ...s }) => s),
      }
    })
  }

  /** Everything waiting for this person, including what a colleague's job needs their senior yes for. */
  async waiting(who: Person): Promise<WaitingView[]> {
    return this.cfg.db.tx(async (q) => cards(q, who, await waitingRows(q, who, null), await namesFor(q, who.orgId), null))
  }
}

/** The card goes when the person says so, and comes back when the job was taken up again and stopped once more. */
const endOf = (j: JobDb): JobView['ended'] => (!['stopped', 'failed'].includes(j.status) || (j.endSeenAt !== null && j.endSeenAt >= j.updatedAt) ? null : { why: j.statusReason ?? 'It could not finish.', byPerson: j.statusReason === STOPPED_BY_PERSON })

async function worked(q: Query, who: Person, jobId: string): Promise<number> {
  return busyMs(await q<{ from: Date; to: Date }>(
    `${TREE} SELECT "createdAt" AS "from", "finishedAt" AS "to" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM tree) AND "finishedAt" IS NOT NULL AND "requestKey" NOT LIKE 'aside:%'
     UNION ALL SELECT "startedAt", "finishedAt" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM tree) AND "tool" NOT IN ('person','team') AND "startedAt" IS NOT NULL AND "finishedAt" IS NOT NULL ORDER BY 1 LIMIT 5000`, who.orgId, jobId, who.userId))
}

/** Which step this one takes back. When that one was taking something back itself: the step that is put back. */
const TURNS_ROUND = `(SELECT b."summary" FROM "CoworkerAction" b WHERE b."organizationId" = $1 AND b."id" = a."undoes") AS "undoing",
       (SELECT c."summary" FROM "CoworkerAction" b JOIN "CoworkerAction" c ON c."organizationId" = $1 AND c."id" = b."undoes" WHERE b."organizationId" = $1 AND b."id" = a."undoes") AS "puttingBack"`

/** All steps of the job and its helpers. Long results stay in the database; the page asks for one when it is opened. */
/** Taking a step back shows at that step and in the talk, so it is no step of its own unless it did not work. */
function stepRows(q: Query, who: Person, jobId: string, now: number): Promise<StepDb[]> {
  return q<StepDb>(
    `${TREE} SELECT * FROM (SELECT a."id", a."jobId", a."requestKey", a."tool", a."action", a."summary", a."status", a."reason", a."risk", a."words", a."createdAt", a."finishedAt", a."seniorUserId", t."coworkerId", a."result" IS NOT NULL AS "hasResult", a."proof", a."wayBack" IS NOT NULL AND a."finishedAt" > $4::timestamptz AS "back",
         ${TURNS_ROUND}, u."status" AS "undone", CASE WHEN u."status" = 'done' AND u."wayBack" IS NOT NULL AND u."finishedAt" > $4::timestamptz THEN u."id" END AS "putBack",
         CASE WHEN a."tool" IN ('plan','person') OR a."status" = 'running' OR (a."tool" = 'team' AND a."action" = 'question') THEN a."args" END AS "args", CASE WHEN a."tool" = 'person' OR (a."tool" = 'team' AND a."action" = 'question') THEN a."result" END AS "result", CASE WHEN a."status" = 'done' AND jsonb_typeof(a."result") = 'object' THEN ${SEEN} END AS "seen"
       FROM "CoworkerAction" a JOIN tree t ON a."jobId" = t."id"
         LEFT JOIN LATERAL (SELECT * FROM "CoworkerAction" x WHERE x."organizationId" = $1 AND x."undoes" = a."id" AND x."againAt" IS NULL AND x."status" IN ('waiting','approved','running','done','unsure') LIMIT 1) u ON true
       WHERE a."organizationId" = $1 AND ${NOT_TAKEN_BACK} AND a."reason" IS DISTINCT FROM 'edited' AND (a."undoes" IS NULL OR a."status" IN ('approved','running','failed','unsure','refused')) ORDER BY a."createdAt" DESC, a."id" DESC LIMIT 800) s ORDER BY "createdAt", "id"`, who.orgId, jobId, who.userId, new Date(now - UNDO_DAYS * 86_400_000).toISOString())
}
const stepView = (s: StepDb, nameOf: NameOf): TeamStep => ({
  id: s.id, key: s.requestKey, summary: s.puttingBack ? `Put back: ${s.puttingBack}` : s.undoing ? `Take back: ${s.undoing}` : s.summary, status: s.status, reason: s.reason, at: s.createdAt, coworker: nameOf(s.coworkerId), coworkerId: s.coworkerId, tool: s.tool, risk: s.risk, hasResult: s.hasResult && s.tool !== 'person', words: s.words, proof: s.proof, canUndo: s.status === 'done' && s.back && (s.undone === null || s.undone === 'waiting'), undone: s.undone === 'done', putBack: s.putBack, jobId: s.jobId, action: s.action, args: s.args, seen: seenOf(s),
})

function helperQuestions(rows: readonly StepDb[]): Array<HelperQuestionView & { jobId: string }> {
  return rows.filter((r) => r.tool === 'team' && r.action === 'question' && ['waiting', 'done'].includes(r.status)).map((r) => {
    const a = isRecord(r.args) ? r.args : {}
    return { id: r.id, jobId: r.jobId, question: String(a.question ?? ''), guess: String(a.myGuess ?? ''), answer: isRecord(r.result) && typeof r.result.answer === 'string' ? r.result.answer : null, open: r.status === 'waiting' }
  })
}

/** The whole talk in the order it happened: what was said, what was written beside a step, and each question with its answer. */
async function talk(q: Query, orgId: string, jobId: string, rows: readonly StepDb[], nameOf: NameOf): Promise<MessageView[]> {
  const said = (await q<{ id: string; role: MessageView['role'] | 'news'; text: string; turn: number | null; drops: string[] | null; createdAt: Date }>(`SELECT * FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "seq" LIMIT 1000`, orgId, jobId))
    .map((m): MessageView => ({ id: m.id, role: m.role === 'news' ? 'note' : m.role, text: m.role === 'news' ? newsForPerson(m.text) : m.text, at: m.createdAt, read: m.role !== 'person' || m.turn !== null, beside: false, by: null, canTakeBack: m.role === 'person' && m.turn === null && (m.drops ?? []).length === 0 }))
  const questions = rows.filter((r) => r.tool === 'person' && r.status === 'done')
  const asked = answered(questions.map((r) => ({ ...r, at: r.createdAt, answeredAt: r.finishedAt, helper: r.jobId !== jobId })), nameOf)
  return inOrder([...said, ...withoutTwice(await besideCalls(q, orgId, jobId), said)], asked, questions.filter((r) => r.jobId === jobId))
}

/** An answer on a card that the coworker has not read yet says so, and can be taken back. */
const withUnread = (all: readonly MessageView[], unread: ReadonlySet<string>): MessageView[] => all.map((m) => (m.id.startsWith('answer:') && unread.has(m.id.slice('answer:'.length)) ? { ...m, read: false, canTakeBack: true } : m))

/** Jobs of this person that wait for someone else's yes, with that person's name. */
async function forOthers(q: Query, who: Person): Promise<Map<string, string>> {
  const rows = await q<{ rootId: string; name: string | null }>(
    `WITH RECURSIVE w AS (SELECT a."seniorUserId", j."id", j."parentJobId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
         WHERE a."organizationId" = $1 AND a."status" = 'waiting' AND a."seniorUserId" IS NOT NULL AND a."seniorUserId" <> $2 AND j."userId" = $2
       UNION SELECT w."seniorUserId", p."id", p."parentJobId" FROM "CoworkerJob" p JOIN w ON w."parentJobId" = p."id" WHERE p."organizationId" = $1)
     SELECT w."id" AS "rootId", (SELECT u."name" FROM "User" u WHERE u."id" = w."seniorUserId" AND u."organizationId" = $1) AS "name" FROM w WHERE w."parentJobId" IS NULL`, who.orgId, who.userId)
  return new Map(rows.map((r) => [r.rootId, r.name ?? 'a colleague']))
}

function waitingRows(q: Query, who: Person, jobId: string | null): Promise<WaitingDb[]> {
  return q<WaitingDb>(
    `${TREE} SELECT a.*, r."goal", r."title", r."id" AS "rootId", ${TURNS_ROUND}, CASE WHEN j."parentJobId" IS NULL THEN NULL ELSE j."goal" END AS "task", j."coworkerId", j."userId" AS "jobUserId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       CROSS JOIN LATERAL (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."goal", j."title" UNION SELECT p."id", p."parentJobId", p."goal", p."title" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
         SELECT "id","goal","title" FROM up WHERE "parentJobId" IS NULL LIMIT 1) r
     WHERE a."organizationId" = $1 AND a."status" = 'waiting' AND a."tool" <> 'team' AND ($2::text IS NULL OR a."jobId" IN (SELECT "id" FROM tree))
       AND ((a."seniorUserId" IS NULL AND j."userId" = $3) OR (a."seniorUserId" = $3 AND j."userId" <> $3)) ORDER BY a."createdAt", a."id" LIMIT 100`,
    who.orgId, jobId, who.userId,
  )
}

/** `files`: those of the one job shown, or null to look them up for each card. A colleague's files are never listed here. */
async function cards(q: Query, who: Person, rows: readonly WaitingDb[], nameOf: NameOf, files: FileView[] | null): Promise<WaitingView[]> {
  const out: WaitingView[] = []
  for (const a of rows) {
    const own = a.jobUserId !== who.userId ? [] : files ?? (await jobFiles(q, who.orgId, a.rootId))
    const [asker] = a.jobUserId === who.userId ? [] : await q<{ name: string | null }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, a.jobUserId)
    out.push({ ...card(a, nameOf, who.userId), computer: kindOf(a) === 'yes' ? await computerOnCard(q, who.orgId, a) : null, colleague: a.jobUserId === who.userId ? null : asker?.name ?? 'A colleague', facts: kindOf(a) === 'yes' ? await factsFor(q, who, a, own) : null, shows: kindOf(a) === 'question' ? await previews(q, who, a.args, own) : [] })
  }
  return out
}

const card = (a: WaitingDb, nameOf: NameOf, userId: string): Omit<WaitingView, 'facts' | 'colleague' | 'shows' | 'computer'> => ({
  kind: kindOf(a), id: a.id, hash: a.hash, jobId: a.rootId, goal: a.goal, title: a.title ?? firstWords(a.goal), undo: a.undoes ? a.puttingBack ?? a.undoing ?? '' : null, putsBack: a.puttingBack !== null, coworker: nameOf(a.coworkerId), coworkerId: a.coworkerId, tool: a.tool, action: a.action, what: actionName(a.tool, a.action), risk: a.risk, task: a.task === null ? null : a.task.split('\n\n')[0]!, repeat: a.reason === 'repeat', samePerson: a.reason === 'same-person', fit: a.fit ?? null, fitWhy: a.fit === 'fits' ? null : a.fitWhy || null, notes: a.notes ?? [], nowhere: a.nowhere ?? [],
  details: a.args, mayEdit: a.jobUserId === userId && !a.undoes ? editableIn(a.tool, a.action, a.args) : [], edited: a.edited ?? [], needsDevice: a.needsStepUp, expiresAt: a.expiresAt, askedBy: a.jobUserId, at: a.createdAt,
})
