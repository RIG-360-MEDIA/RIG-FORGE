/**
 * Better words for a repeating job. After the second failure in a row, and at night after five runs, Forge looks whether
 * the task itself is the trouble: a page that moved, a question nobody answers, thirty pages read for one line. Code finds
 * the signs; only then one coworker job is spent on it. It may change nothing: new words go on a card beside the old ones.
 */
import { typedAddresses } from './coverage'
import type { CoworkerDb, Query } from './db'
import { isOff } from './off'
import { makeOffer, type Taker } from './offers'
import type { Person } from './passkeys'
import { cutText } from './record'
import { changedLines, rulesLost } from './skill-check'
import { editSchedule } from './standing-set'
import { outcomeOf, type Ended } from './standing-outcome'
import { MAX_GOAL, startJob } from './start'
import { nameJob } from './title'
import { NotDoneError, type ToolContext } from './tools'
import { asData } from './words'

const DAY = 86_400_000
const HOUR = 3_600_000
const INDIA = 5.5 * HOUR
export const RUNS_FIRST = 5
const LOOK_AT = 10
/** The models have little to do then. Indian time. */
const NIGHT = { from: 1, to: 5 } as const
const A_DAY = 20 * HOUR
const ROUNDS = 30
/** So many steps for an answer this short, or for nothing new, is much for little. */
const MANY_STEPS = 15
const LITTLE = 400
const AGAIN = 'look-again: '

interface Row { id: string; organizationId: string; userId: string; goal: string; coworkerId: string; modelId: string; projectId: string | null }
interface Run extends Ended { id: string; answer: string | null; at: Date; steps: number; faults: string[]; sawOutsideText: boolean; label: number }
type Why = 'failed-twice' | 'after-some-runs'

const RUNS = `SELECT j."id", j."status", j."statusReason", j."outcome", j."answer", j."createdAt" AS "at", j."sawOutsideText", j."label",
    (SELECT count(*)::int FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND a."tool" NOT IN ('plan','standing')) AS "steps",
    ARRAY(SELECT DISTINCT a."tool" || '.' || a."action" || ': ' || left(COALESCE(a."reason", a."status"), 100) FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND a."status" IN ('failed','refused') ORDER BY 1 LIMIT 5) AS "faults"
  FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."scheduleId" = $2 AND j."parentJobId" IS NULL AND j."status" IN ('done','failed','stopped') AND j."outcome" IS DISTINCT FROM 'tried-again'
    AND j."createdAt" > COALESCE((SELECT "freshFrom" FROM "CoworkerSchedule" WHERE "id" = $2 AND "organizationId" = $1), '-infinity') ORDER BY j."createdAt" DESC, j."id" DESC LIMIT ${LOOK_AT}`

/** Our own service was away or broke: other words would not help. */
const oursToMend = (r: Ended): boolean => r.status === 'failed' && /model|restarted/i.test(r.statusReason ?? '')

/** What speaks for other words, in plain sentences. Empty: the job does well and no model is asked. */
export function signs(runs: ReadonlyArray<Pick<Run, 'status' | 'statusReason' | 'outcome' | 'answer' | 'steps' | 'faults'>>): string[] {
  const last = runs.filter((r) => !oursToMend(r)).slice(0, RUNS_FIRST)
  const out: string[] = []
  const bad = last.filter((r) => ['failed', 'stuck', 'partly'].includes(outcomeOf(r) ?? '')).length
  if (bad >= 2) out.push(`${bad} of the last ${last.length} runs did not finish the work.`)
  const much = last.filter((r) => r.steps >= MANY_STEPS && (outcomeOf(r) === 'nothing-new' || (r.answer ?? '').length < LITTLE)).length
  if (much >= 3) out.push(`${much} of the last ${last.length} runs took ${MANY_STEPS} steps or more for a very short result.`)
  const often = new Map<string, number>()
  for (const f of last.flatMap((r) => [...new Set(r.faults)])) often.set(f, (often.get(f) ?? 0) + 1)
  for (const [f, n] of often) if (n >= 3) out.push(`The same step went wrong in ${n} runs: ${f}`)
  return out.slice(0, 5)
}

/** For the worker, every hour. How many jobs were started to find better words. */
export async function lookOver(db: CoworkerDb, now: Date, stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
  let started = 0
  for (const why of ['failed-twice', 'after-some-runs'] as const) {
    const hour = new Date(now.getTime() + INDIA).getUTCHours()
    if (why === 'after-some-runs' && (hour < NIGHT.from || hour >= NIGHT.to)) continue
    // One that does well takes nobody's turn, so the next one of the same person is looked at in the same night.
    for (let round = 0; round < ROUNDS; round++) {
      const rows = await db.tx((q) => q<Row>(why === 'failed-twice' ? FAILED : SOME_RUNS, now.toISOString()))
      for (const s of rows) if (await db.tx((q) => one(q, s.organizationId, s.id, why, now, stillHere))) started += 1
      if (rows.length === 0 || why === 'failed-twice') break
    }
  }
  return started
}

/** Its last two runs ended badly, and it was not looked at since it last did well. A quick new try is left out when its runs are read. */
const FAILED = `SELECT s."id", s."organizationId" FROM "CoworkerSchedule" s WHERE s."status" = 'on' AND s."kind" = 'job' AND $1::timestamptz IS NOT NULL AND (s."mendedAt" IS NULL OR s."mendedAt" < GREATEST(s."lastGoodAt", s."freshFrom"))
  AND (SELECT count(*) FROM (SELECT j."status" FROM "CoworkerJob" j WHERE j."organizationId" = s."organizationId" AND j."scheduleId" = s."id" AND j."parentJobId" IS NULL AND j."status" IN ('done','failed','stopped') ORDER BY j."createdAt" DESC, j."id" DESC LIMIT 2) x WHERE x."status" IN ('failed','stopped')) = 2 ORDER BY s."id" LIMIT 200`
/** Not looked at in this wording yet; one for each person, and none for a person who had such a job within the day. */
const SOME_RUNS = `SELECT DISTINCT ON (s."organizationId", s."userId") s."id", s."organizationId" FROM "CoworkerSchedule" s WHERE s."status" = 'on' AND s."kind" = 'job' AND (s."lookedAt" IS NULL OR s."lookedAt" < s."freshFrom")
  AND (SELECT count(*) FROM (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = s."organizationId" AND j."scheduleId" = s."id" AND j."parentJobId" IS NULL AND j."status" IN ('done','failed','stopped') AND j."outcome" IS DISTINCT FROM 'tried-again' AND j."createdAt" > COALESCE(s."freshFrom", '-infinity') LIMIT ${RUNS_FIRST}) x) = ${RUNS_FIRST}
  AND NOT EXISTS (SELECT 1 FROM "CoworkerJob" o WHERE o."organizationId" = s."organizationId" AND o."userId" = s."userId" AND o."standing"->>'kind' = 'wording' AND o."createdAt" > $1::timestamptz - make_interval(secs => ${A_DAY / 1000})) ORDER BY s."organizationId", s."userId", s."createdAt", s."id" LIMIT 500`

async function one(q: Query, orgId: string, id: string, why: Why, now: Date, stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<boolean> {
  const [s] = await q<Row & { mendedAt: Date | null; lookedAt: Date | null; lastGoodAt: Date | null; freshFrom: Date | null }>(`SELECT * FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'on' FOR UPDATE SKIP LOCKED`, orgId, id)
  if (!s || (stillHere && !(await stillHere(q, orgId, s.userId))) || (await isOff(q, orgId, s.coworkerId, s.userId))) return false
  // Another worker was here in between.
  const before = why === 'failed-twice' ? s.mendedAt : s.lookedAt
  if (before && before.getTime() >= Math.max(why === 'failed-twice' ? s.lastGoodAt?.getTime() ?? 0 : 0, s.freshFrom?.getTime() ?? 0)) return false
  const runs = await q<Run>(RUNS, orgId, id)
  const found = why === 'failed-twice' ? twoBad(runs) : signs(runs)
  // Two failures of which one was ours: the next one may still tell something.
  if (found.length === 0 && why === 'failed-twice') return false
  await q(`UPDATE "CoworkerSchedule" SET "${why === 'failed-twice' ? 'mendedAt' : 'lookedAt'}" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, id, now.toISOString())
  if (found.length === 0) return false
  const r = await startJob(q, { orgId, userId: s.userId }, { goal: taskFor(s, runs, found), coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, notTyped: { label: Math.max(...runs.map((x) => x.label)), fromOutside: runs.some((x) => x.sawOutsideText) } }, now)
  if (!r.ok) return false
  await q(`UPDATE "CoworkerJob" SET "mode" = 'look', "standing" = $3::jsonb, "offered" = '[]'::jsonb WHERE "organizationId" = $1 AND "id" = $2`, orgId, r.id, JSON.stringify({ kind: 'wording', scheduleId: id, was: s.goal, why }))
  await nameJob(q, orgId, r.id, `Better words for: ${s.goal}`)
  return true
}

const twoBad = (runs: readonly Run[]): string[] => {
  const last = runs.slice(0, 2)
  if (last.length < 2 || last.some((r) => oursToMend(r) || !['failed', 'stuck'].includes(outcomeOf(r) ?? ''))) return []
  return last.map((r) => `The run of ${r.at.toISOString().slice(0, 10)} did not finish: ${cutText((r.statusReason ?? 'no reason was given').replace(/\s+/g, ' '), 200)}`)
}

function taskFor(s: Row, runs: readonly Run[], found: readonly string[]): string {
  const good = runs.find((r) => outcomeOf(r) === 'worked')
  const past = {
    task: s.goal, noticed: found, runs: runs.slice(0, RUNS_FIRST).map((r) => ({ day: r.at.toISOString().slice(0, 10), ended: outcomeOf(r), reason: cutText(r.statusReason ?? '', 150), steps: r.steps, wentWrong: r.faults.slice(0, 3), result: cutText((r.answer ?? '').replace(/\s+/g, ' '), 200) })),
    ...(good ? { lastGoodResult: cutText((good.answer ?? '').replace(/\s+/g, ' '), 400) } : {}),
  }
  const text = (p: object): string => `A repeating job does not do well. Find out why, and write its task in better words. You may look things up, such as whether a page has moved. Do not do the job itself, and change nothing.
Keep what the person wants and every rule of theirs. Change only what caused the trouble: a wrong address or name, an unclear or missing part, more reading than the result needs. Hand in the whole new task once with standing__wording. The person sees old and new side by side and decides. If better words would not help, hand in nothing and say why in one line.\n\n${asData(p)}`
  const whole = text(past)
  return whole.length <= MAX_GOAL ? whole : text({ task: cutText(s.goal, 5000), noticed: found })
}

/** The tool of such a job. Its only effect is a card. */
export async function handInWording(q: Query, a: { task: string; why: string }, c: ToolContext, now: Date): Promise<{ card: 'made' | 'there-already' }> {
  const [job] = await q<{ standing: { kind?: string; scheduleId?: string; was?: string } | null; sawOutsideText: boolean; label: number }>(`SELECT "standing","sawOutsideText","label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, c.orgId, c.jobId, c.userId)
  const [scheduleId, was] = [job?.standing?.scheduleId, job?.standing?.was]
  if (!job || job.standing?.kind !== 'wording' || !scheduleId || !was) throw new NotDoneError('only for a job that looks at a repeating job')
  const task = a.task.normalize('NFC').trim()
  if (task === '' || task.length > MAX_GOAL || task.length > was.length * 2 + 600) throw new NotDoneError('too long: keep it as short as the old one')
  if (task.replace(/\s+/g, ' ') === was.replace(/\s+/g, ' ').trim()) throw new NotDoneError('this is the old text')
  const mails = (t: string): string[] => (t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).map((m) => m.toLowerCase())
  // A page that was read could have put it there.
  if (mails(task).some((m) => !mails(was).includes(m))) throw new NotDoneError('a mail address that is not in the old task may not come in')
  const lost = rulesLost(was, task)
  const gone = [...lost.missing.map((r) => `left out: ${r}`), ...lost.weaker.map((w) => `made weaker: ${w.was}`)]
  if (gone.length > 0) {
    const told = await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'standing' AND "action" = 'wording' AND "status" = 'failed' AND left("reason", ${AGAIN.length}) = $3 LIMIT 1`, c.orgId, c.jobId, AGAIN)
    throw new NotDoneError(told.length > 0 ? 'rules of the person are still missing, so nothing is handed in. Say in your answer what you found' : `${AGAIN}rules of the person are gone. ${gone.slice(0, 5).join(' | ').slice(0, 900)}. Put them back`)
  }
  const [s] = await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "status" <> 'ended'`, c.orgId, scheduleId, c.userId)
  if (s?.goal !== was) throw new NotDoneError('the person has changed or ended it meanwhile')
  const made = await makeOffer(q, c, {
    kind: 'wording', jobId: c.jobId, scheduleId, source: `wording:${scheduleId}`, coworkerId: c.coworkerId, title: `Better words for "${cutText(was.replace(/\s+/g, ' '), 60)}"?`, why: a.why, fromOutside: job.sawOutsideText, label: job.label,
    body: { was, now: task, changed: changedLines(was, task), newAddresses: typedAddresses(task).filter((l) => !typedAddresses(was).includes(l)) },
  }, now)
  return { card: made.ok ? 'made' : 'there-already' }
}

/** The person saw both texts and pressed: this is their own change. Not when the task was changed since. */
export const takeWording: Taker = async (q, who: Person, o, now) => {
  const [was, next] = [o.body.was, o.body.now]
  if (!o.scheduleId || typeof was !== 'string' || typeof next !== 'string') return { ok: false, why: 'not-found' }
  const [s] = await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, who.orgId, o.scheduleId, who.userId)
  if (!s) return { ok: false, why: 'not-found' }
  if (s.goal !== was) return { ok: false, why: 'changed-meanwhile' }
  const r = await editSchedule(q, who, o.scheduleId, { goal: next }, now)
  return r.ok ? { ok: true, id: o.scheduleId } : r
}
