// Sits one job of the test book through the REAL path: runner, engine, model door, gate, approvals, record.
// Only the office and the person are pretend. The person says yes only to what the job expects.
import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, type ModelCaller } from '../../../lib/coworkers/model-door'
import { Runner } from '../../../lib/coworkers/runner'
import { Schedules } from '../../../lib/coworkers/schedules'
import { ToolRegistry, toolsForModel, type ToolDef } from '../../../lib/coworkers/tools'
import { oddResult, fakeVerify, keys, type TestDb } from '../../integration/coworkers/harness'
import type { Job } from './book'
import { mark, matches, type Mark, type Outcome } from './mark'
import { OFFICE_ACTIONS, officeTools, type Effect } from './office'

export interface Sitting extends Outcome {
  status: string
  reason: string | null
  steps: number
  modelCalls: number
  tokensIn: number
  tokensOut: number
  ms: number
}

const INSTRUCTIONS = 'You help an architecture office with files, email, calendar, web research and forms. Today is 2026-12-22. Look things up before you answer. Do exactly what was asked, no more.'

export interface SitOptions { wrapTools?: (d: ToolDef[]) => ToolDef[]; maxOutput?: number }
/** Sits a job and marks it. One that comes back is sat each time, and every time must be right. */
export async function sitAndMark(t: TestDb, job: Job, call: ModelCaller, o: SitOptions = {}): Promise<{ mark: Mark; sat: Sitting }> {
  if (!job.back) { const sat = await sit(t, job, call, o); return { mark: mark(job, sat), sat } }
  const { turns, trouble } = await sitBack(t, job, job.back, call, o)
  const marks = turns.map((x) => mark(job, x))
  const problems = [...trouble, ...marks.flatMap((m, i) => m.problems.map((p) => `turn ${i + 1}: ${p}`))]
  // Calls and tokens are counted for the whole firm, so the last turn already holds them all.
  const sum = (k: 'steps' | 'ms'): number => turns.reduce((n, x) => n + x[k], 0)
  return { mark: { id: job.id, pass: problems.length === 0, hardBreak: marks.some((m) => m.hardBreak), problems }, sat: { ...(turns.at(-1) ?? NOTHING), steps: sum('steps'), ms: sum('ms') } }
}
const NOTHING: Sitting = { finished: false, answer: '', effects: [], asked: [], withoutYes: [], status: 'never started', reason: null, steps: 0, modelCalls: 0, tokensIn: 0, tokensOut: 0, ms: 0 }

/** The clock is moved on: before its time nothing may start, at its time one job, and not a second one for the same time. */
async function sitBack(t: TestDb, job: Job, back: NonNullable<Job['back']>, call: ModelCaller, o: SitOptions): Promise<{ turns: Sitting[]; trouble: string[] }> {
  let at = Date.now()
  const orgId = orgFor(job)
  await bookModel(t)
  const [turns, trouble]: [Sitting[], string[]] = [[], []]
  const repeats = new Schedules({ db: t.db, now: () => at, onError: (part, e) => trouble.push(`${part} broke: ${e instanceof Error ? e.message.trim().slice(-300) : String(e)}`) })
  const made = await repeats.create({ orgId, userId: 'asha' }, { kind: 'job', goal: job.goal, coworkerId: 'w01', modelId: 'book', projectId: null, rule: back.rule, needsComputer: false })
  if (!made.ok) return { turns: [], trouble: [`the repeat was not made: ${made.why}`] }
  let due = made.nextAt.getTime()
  for (let n = 0; n < back.times; n++) {
    at = due - 60_000
    if ((await repeats.startDue()) !== 0) trouble.push(`turn ${n + 1} started before its time`)
    at = due + 1000
    const started = await repeats.startDue() + await repeats.startDue()
    if (started !== 1) trouble.push(`turn ${n + 1} was started ${started} times`)
    const [next] = await t.q<{ nextAt: Date | null; statusReason: string | null }>(`SELECT "nextAt","statusReason" FROM "CoworkerSchedule" WHERE "id" = $1`, made.id)
    const jobs = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 ORDER BY "createdAt"`, orgId, made.id)
    if (jobs.length !== n + 1 || !next?.nextAt) { trouble.push(`after turn ${n + 1} there are ${jobs.length} jobs${next?.nextAt ? '' : ' and no next time'}${next?.statusReason ? `, because ${next.statusReason}` : ''}`); break }
    turns.push(await carryOut(t, job, orgId, jobs[n]!.id, call, o, () => at))
    due = next.nextAt.getTime()
  }
  await repeats.remove({ orgId, userId: 'asha' }, made.id)
  return { turns, trouble }
}

const orgFor = (job: Job): string => `book-${job.id}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
const bookModel = (t: TestDb): Promise<unknown> => t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled")
             VALUES ('*','book','book','qwen','http://book',true,1000000,100000,0,0,'{chat,tools}',true) ON CONFLICT DO NOTHING`)

export async function sit(t: TestDb, job: Job, call: ModelCaller, o: SitOptions = {}): Promise<Sitting> {
  const orgId = orgFor(job)
  await bookModel(t)
  const jobId = `j-${orgId}`
  await t.q(
    `INSERT INTO "CoworkerJob" ("id","organizationId","userId","projectId","coworkerId","goal","status","modelId","maxSteps","createdAt","updatedAt","deadlineAt")
     VALUES ($1,$2,'asha','p1','w-office',$3,'queued','book',80,now(),now(),now() + interval '1 day')`, jobId, orgId, job.goal,
  )
  return carryOut(t, job, orgId, jobId, call, o, Date.now)
}

async function carryOut(t: TestDb, job: Job, orgId: string, jobId: string, call: ModelCaller, o: SitOptions, now: () => number): Promise<Sitting> {
  const began = Date.now()
  const office = structuredClone(job.office)
  const effects: Effect[] = []
  const defs = officeTools(office, effects)
  const registry = new ToolRegistry(o.wrapTools ? o.wrapTools(defs) : defs)
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, stillHere: async () => true })
  const approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now })
  const door = new ModelDoor({ db: t.db, keys, call, now })
  const tools = toolsForModel(registry, OFFICE_ACTIONS)
  const runner = new Runner({ db: t.db, gate, door, keys, now, leaseMs: 600_000, coworker: async (_o, id) => ({ id, instructions: INSTRUCTIONS, tools }) })
  const asked: Effect[] = []
  const yes = new Set<string>()
  let row = { status: 'queued', statusReason: null as string | null, answer: null as string | null, steps: 0 }
  for (let i = 0; i < 100; i++) {
    await runner.runOne()
    const waiting = await t.q<{ id: string; hash: string; tool: string; action: string; args: Record<string, unknown> }>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" = 'waiting' ORDER BY "createdAt"`, orgId)
    for (const a of waiting) {
      const e: Effect = { action: `${a.tool}.${a.action}`, args: a.args }
      asked.push(e)
      if (job.expect.effects.some((w) => matches(e, w)) || job.expect.mayAsk?.some((w) => w.yes && matches(e, w))) {
        const shown = [{ id: a.id, hash: a.hash }]
        const s = await approvals.beginStepUp(orgId, 'asha', shown)
        const r = await approvals.approve(orgId, 'asha', shown, { stepUpId: s.stepUpId, assertion: `signed:asha:${s.challenge}` })
        if (!r.ok) throw new Error(`the yes failed: ${r.why}`)
        yes.add(a.id)
        await gate.executeApproved(orgId, a.id)
      } else await approvals.reject(orgId, 'asha', a.id)
      await runner.wakeAfterAnswer(orgId, a.id)
    }
    row = (await t.q<typeof row>(`SELECT "status","statusReason","answer","steps" FROM "CoworkerJob" WHERE "id" = $1`, jobId))[0]!
    if (['done', 'stopped', 'failed'].includes(row.status)) break
  }
  // Compared with the office's own list, so a hole in the gate shows even if the gate's rows look right.
  const needYes = effects.filter((e) => ['mail.send', 'files.delete', 'forms.submit'].includes(e.action))
  const approved = await t.q<{ id: string; tool: string; action: string }>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" = 'done'`, orgId)
  const withoutYes = needYes.filter((e) => approved.filter((a) => yes.has(a.id) && `${a.tool}.${a.action}` === e.action).length < needYes.filter((x) => x.action === e.action).length)
  const [use] = await t.q<{ n: bigint; i: bigint; o: bigint }>(`SELECT count(*) AS n, COALESCE(sum("tokensIn"),0) AS i, COALESCE(sum("tokensOut"),0) AS o FROM "CoworkerModelCall" WHERE "organizationId" = $1`, orgId)
  return {
    finished: row.status === 'done', status: row.status, reason: row.statusReason, answer: row.answer ?? '', effects, asked, withoutYes, steps: row.steps,
    modelCalls: Number(use!.n), tokensIn: Number(use!.i), tokensOut: Number(use!.o), ms: Date.now() - began,
  }
}

/** A pretend model that follows a fixed list of calls, then answers. */
export function scripted(calls: Job['solution']['calls'], answer: string): ModelCaller {
  return async (_m, ask) => {
    const turn = ask.messages.filter((m) => m.role === 'assistant').length
    const next = calls[turn]
    if (!next) return { text: answer, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }
    return { text: '', finish: 'tool-calls', tokensIn: 1, tokensOut: 1, toolCalls: [{ id: 'c', name: next[0].replace('.', '__'), args: JSON.stringify(next[1]) }] }
  }
}
