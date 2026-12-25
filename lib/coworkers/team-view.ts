/** The helpers of one job, for the page: who works on what, who waits for whom, what came back. And stopping one of them. */
import { addMessage } from './chat'
import type { CoworkerDb, Query } from './db'
import { doingNow, worthSeeing } from './desk-view'
import type { StepView } from './desk'
import type { Person } from './passkeys'
import { giveBack, STOPPED_BY_LEAD, STOPPED_BY_PERSON, stopTree } from './stop'
import { FINISHED, wake } from './wake'
import { REASONS } from './words'

export type HelperState = 'working' | 'line' | 'away' | 'you' | 'asks' | 'helper' | 'done' | 'stopped' | 'failed' | 'not-mine'
export interface HelperQuestionView { id: string; question: string; guess: string; answer: string | null; open: boolean }
export interface HelperView {
  id: string; parentId: string; coworkerId: string; coworker: string
  /** What it was asked to do, in the words of the coworker that asked. */
  task: string
  state: HelperState
  /** One line for now: what it does, or why it waits. */
  line: string
  at: Date; again: number
  questions: HelperQuestionView[]
  /** What the asking coworker added later, or why it sent the work back. */
  told: Array<{ at: Date; words: string }>
  /** The values it was asked for, by name. */
  values: Array<{ name: string; value: string }>
  /** What it gave back, in full. */
  answer: string | null
  steps: StepView[]
  /** It still works, so the person may stop it. */
  open: boolean
}
/** A coworker that hands its own request on whole also copies Forge's note about the time. That is not for the person. */
const taskOf = (h: { goal: string; task: string | null }): string => (h.task ?? h.goal.split('\n\n')[0]!).split(/\n\n(?:\(Written on |The person you work for\. )/)[0]!

interface HelperDb { id: string; parentJobId: string; coworkerId: string; goal: string; status: string; statusReason: string | null; answer: string | null; again: number; createdAt: Date; task: string | null; fields: unknown; told: Array<{ at: string; words: string }> | null }
export interface TeamStep extends StepView { jobId: string; action: string; args: unknown }

/** All helpers under the job, those asked first on top. The job must be the person's own. */
export async function teamRows(q: Query, who: Person, rootId: string): Promise<HelperDb[]> {
  return q<HelperDb>(
    `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3
       UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1 AND NOT c."quiet")
     SELECT j."id", j."parentJobId", j."coworkerId", j."goal", j."status", j."statusReason", j."answer", j."again", j."createdAt", j."fields",
       (SELECT jsonb_agg(jsonb_build_object('at', m."createdAt", 'words', m."text") ORDER BY m."seq") FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'asks') AS "told",
       (SELECT a."args"->>'task' FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."parentJobId" AND a."tool" = 'team' AND a."action" = 'ask' AND a."result"->>'jobId' = j."id" LIMIT 1) AS "task"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM tree) AND j."id" <> $2 ORDER BY j."createdAt", j."id"`, who.orgId, rootId, who.userId)
}

const STATES: Record<string, [HelperState, string]> = { 'needs-a-yes': ['you', 'Waiting for you'], 'needs-answer': ['asks', 'Asks back'], 'waiting-for-helper': ['helper', 'Waiting for its own helper'] }
function stateOf(h: HelperDb, running: TeamStep | undefined): [HelperState, string] {
  if (h.status === 'done') return ['done', 'Finished']
  if (h.status === 'stopped') return ['stopped', h.statusReason === STOPPED_BY_PERSON ? 'Stopped by you' : h.statusReason === STOPPED_BY_LEAD ? 'No longer needed' : h.statusReason === REASONS['not-mine'] ? 'Not its kind of work' : h.statusReason ?? 'Stopped']
  if (h.status === 'failed') return ['failed', h.statusReason ?? 'Could not finish']
  if (h.status === 'queued') return h.statusReason === 'waiting-for-model' ? ['away', 'The model is away, trying again'] : ['line', 'Starts soon']
  if (h.status === 'waiting') return STATES[h.statusReason ?? ''] ?? ['working', 'Working']
  return ['working', running ? doingNow(running) : 'Thinking']
}

const valuesOf = (fields: unknown): HelperView['values'] => (typeof fields === 'object' && fields !== null && !Array.isArray(fields) ? Object.entries(fields).flatMap(([name, value]) => (typeof value === 'string' && value.trim() !== '' ? [{ name, value }] : [])) : [])

/** `steps` are all steps of the helpers, oldest first. */
export function teamOf(rows: readonly HelperDb[], steps: readonly TeamStep[], questions: ReadonlyArray<HelperQuestionView & { jobId: string }>, nameOf: (id: string) => string): HelperView[] {
  return rows.map((h) => {
    const own = steps.filter((s) => s.jobId === h.id)
    const [state, text] = stateOf(h, own.findLast((s) => s.status === 'running'))
    return {
      id: h.id, parentId: h.parentJobId, coworkerId: h.coworkerId, coworker: nameOf(h.coworkerId), task: taskOf(h), state: h.statusReason === REASONS['not-mine'] ? 'not-mine' : state, line: text, at: h.createdAt, again: h.again,
      questions: questions.filter((x) => x.jobId === h.id).map(({ jobId: _j, ...x }) => x), told: (h.told ?? []).map((m) => ({ at: new Date(m.at), words: m.words })), values: valuesOf(h.fields), answer: h.answer, open: !FINISHED.includes(h.status),
      steps: own.filter((s) => worthSeeing(s) && s.status !== 'waiting').map(({ jobId: _j, args: _g, ...s }) => s),
    }
  })
}

/**
 * The person stops one helper. The rest go on, and the coworker that leads hears that the person did it, so it does not
 * ask for the same again. The asking job is locked before its helper, in the same order as everywhere else.
 */
export async function stopHelper(db: CoworkerDb, who: Person, rootId: string, helperId: string, now = new Date()): Promise<boolean> {
  return db.tx(async (q) => {
    const h = (await teamRows(q, who, rootId)).find((x) => x.id === helperId)
    if (!h) return false
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, h.parentJobId)
    const ended = await stopTree(q, who.orgId, helperId, { reason: STOPPED_BY_PERSON, by: who.userId, now, ownerId: who.userId })
    if (!ended.some((x) => x.id === helperId)) return false
    await addMessage(q, who.orgId, helperId, 'note', STOPPED_BY_PERSON, null, now)
    await giveBack(q, who.orgId, helperId)
    await wake(q, who.orgId, h.parentJobId, 'waiting-for-helper', now)
    return true
  })
}
