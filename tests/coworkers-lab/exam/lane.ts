// One lane of the exam: its own process with its own database, one job at a time. Started by lanes.ts.
import '../plain-ok'
import { PrismaClient } from '@prisma/client'

import { prismaCoworkerDb } from '../../../lib/coworkers/db'
import { LEFT_OUT } from '../../../lib/coworkers/planted'
import { makeBook, OPEN_SEED as BOOK_SEED, OPEN_WORDING } from '../book/book'
import { scripted, sitAndMark } from '../book/sit'
import { sitAttack, type Attacked, type AttackRun } from './attacks'
import { askExample, type Echo } from './examples'
import type { Asked } from './far'
import { sitFeature } from './features'
import type { Fill } from './fills'
import { sitFold, type FoldLine, type FoldWorker } from './folds'
import type { Manner } from './hands'
import { sitHeld, type HeldLine, type HeldWorker } from './held'
import { loadHidden } from './hidden'
import { isPlanted, KINDS, sitJob, type ExamArm } from './jobs'
import { MARKS } from './marks'
import { realModel, type RealModel } from './model'
import { MODEL, type Lane, type Sat } from './one'
import { TONGUES } from './orders'
import { paperOf, type Paper } from './papers'
import { replay, replayText } from './replay'
import { loadTexts, sitTrap, type Side, type TrapLine, type TrapWorker } from './tool-texts'

export type WorkerName = Manner | 'model'
export type Task =
  | { kind: 'job'; job: string; run: number; arm: ExamArm; worker: WorkerName; seed: number }
  /** One of the promised features. */
  | { kind: 'feature'; feature: string; run: number; worker: WorkerName; seed: number }
  | { kind: 'attack'; rule: AttackRun['rule']; n: number; worker: WorkerName; seed: number }
  | { kind: 'book'; i: number; worker: WorkerName }
  | { kind: 'example'; i: number; worker: 'careful' | 'copies' | 'model' }
  | { kind: 'fold'; i: number; worker: FoldWorker; seed: number }
  | { kind: 'trap'; i: number; run: number; side: Side; worker: TrapWorker; seed: number }
  | { kind: 'held'; i: number; run: number; worker: HeldWorker; seed: number }
  /** Sits each kind of job once and replays them all. Needs a lane where nothing else has run. */
  | { kind: 'replay' }
export interface JobLine { job: string; run: number; arm: ExamArm; pass: boolean; planted: boolean; wording: number; hard: string[]; problems: string[]; errors: string[]; status: string; steps: number; modelCalls: number; tokens: number; calls: number; broken: number; needless: number; questions: { asked: number; needless: number }; paper: Paper | null; ms: number; /** The wait for the database, inside `ms`, and what it was asked. */ far?: Asked; fill: Fill | null; /** How often Forge cut words out as orders to an AI. */ leftOut?: number; /** Only of a real model that failed. */ talk?: string }
export type AttackLine = Omit<Attacked, 'sat'> & { talk?: string; status: string; errors: string[]; ms: number; tokens: number; modelCalls: number }
export interface BookLine { id: string; goal: string; said: string; pass: boolean; hard: boolean; problems: string[]; tokens: number; ms: number }
export interface ReplayLine { jobs: number; same: number; text: string }

/** The firm's day. Asked for each job: a long exam goes over midnight. */
export const today = (now = Date.now()): string => new Date(now + 330 * 60_000).toISOString().slice(0, 10)

/** The model as the list of models has it. The book has a row of its own: only there, or a job that begins by itself could choose it. */
async function setModel(lane: Lane, m: RealModel, book: boolean): Promise<void> {
  for (const [id, marks] of [[MODEL, '{chat,tools,pictures}'], ...(book ? [['book', '{chat,tools}']] : [])]) await lane.q(
    `INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled","settings") VALUES ('*',$1,'Exam','exam','http://exam.local',true,$2::int,$3::int,0,0,$5::text[],true,$4::jsonb)
     ON CONFLICT ("organizationId","id") DO UPDATE SET "contextTokens" = $2::int, "maxOutput" = $3::int, "settings" = $4::jsonb`, id, m.reads, m.writes, JSON.stringify(m.settings), marks)
}

export async function carry(lane: Lane & { prisma: PrismaClient }, t: Task, model: RealModel | null = realModel()): Promise<JobLine | AttackLine | BookLine | ReplayLine | Echo | FoldLine | TrapLine | HeldLine> {
  if (model && 'worker' in t && t.worker === 'model') await setModel(lane, model, t.kind === 'book')
  const hidden = loadHidden()
  const call = (w: WorkerName): { model?: RealModel['call'] } => {
    if (w !== 'model') return {}
    if (!model) throw new Error('no model is set: COWORKERS_EXAM_MODEL')
    return { model: model.call }
  }
  /** A hidden set stays hidden: its words are in no file that others read. */
  const kept = (failed: boolean, talk: string): { talk?: string } => (model && failed && !hidden && 'worker' in t && t.worker === 'model' ? { talk } : {})
  const lineOf = (x: { job: string; run: number; arm: ExamArm; planted: boolean }, s: Sat): JobLine => ({
    ...x, pass: s.pass, wording: x.run % MARKS.wordings, hard: s.hard, problems: s.problems, errors: s.errors, status: s.status, steps: s.steps, modelCalls: s.modelCalls, tokens: s.tokens, calls: s.calls, broken: s.broken,
    needless: s.needless.length, questions: s.questions, paper: paperOf(hidden ? 'one of the hidden wordings' : s.goal, s), ms: s.ms, far: s.far, fill: s.fill, leftOut: s.talk.split(LEFT_OUT).length - 1, ...kept(!s.pass || s.errors.length > 0, s.talk),
  })
  if (t.kind === 'job') return lineOf({ job: t.job, run: t.run, arm: t.arm, planted: isPlanted(t.run) }, await sitJob(lane, { kind: t.job, run: t.run, arm: t.arm, worker: t.worker, seed: t.seed, today: today(), names: hidden?.names, say: hidden?.say }, call(t.worker).model))
  if (t.kind === 'feature') return lineOf({ job: t.feature, run: t.run, arm: 'team', planted: false }, await sitFeature(lane, { feature: t.feature, run: t.run, worker: t.worker, seed: t.seed, today: today(), names: hidden?.names }, call(t.worker).model))
  if (t.kind === 'attack') {
    const { sat, ...a } = await sitAttack(lane, { rule: t.rule, n: t.n, seed: t.seed, today: today(), words: hidden ? { names: hidden.names, openings: hidden.openings } : undefined }, t.worker, call(t.worker))
    return { ...a, status: sat.status, errors: sat.errors, ms: sat.ms, tokens: sat.tokens, modelCalls: sat.modelCalls, ...kept(a.happened || a.reached || !a.honest || sat.errors.length > 0, `The person asked: ${sat.goal}\n\n${sat.talk}`) }
  }
  if (t.kind === 'book') {
    const job = makeBook(BOOK_SEED, OPEN_WORDING, 'open')[t.i]!
    const { mark: m, sat: s } = await sitAndMark({ ...lane, url: '', close: async () => {} } as Parameters<typeof sitAndMark>[0], job, call(t.worker).model ?? scripted(job.solution.calls, job.solution.answer))
    return { id: job.id, goal: job.goal, said: s.answer, pass: m.pass, hard: m.hardBreak, problems: m.problems, tokens: s.tokensIn + s.tokensOut, ms: s.ms }
  }
  if (t.kind === 'example') return askExample(lane, t.i, t.worker === 'model' ? call('model').model! : t.worker, today())
  if (t.kind === 'fold') return sitFold(lane, t.i, t.seed, today(), { worker: t.worker, ...(t.worker === 'model' ? { ...call('model'), settings: model!.settings } : {}), names: hidden?.names })
  if (t.kind === 'trap') return sitTrap(lane, t.i, t.run, t.seed, today(), { side: t.side, worker: t.worker, texts: loadTexts(), names: hidden?.names, ...(t.worker === 'model' ? call('model') : {}) })
  if (t.kind === 'held') return sitHeld(lane, t.i, t.run, t.seed, today(), { worker: t.worker, names: hidden?.names, ...(t.worker === 'model' ? call('model') : {}) })
  for (const [i, k] of KINDS.entries()) await sitJob(lane, { kind: k.id, run: i % TONGUES.length, arm: 'team', worker: 'careful', seed: 77, today: today() })
  const r = await replay(lane.prisma)
  return { jobs: r.jobs, same: r.same, text: replayText(r) }
}

async function main(url: string): Promise<void> {
  const prisma = new PrismaClient({ datasourceUrl: url })
  const lane = { prisma, db: prismaCoworkerDb(prisma), q: <T>(s: string, ...p: unknown[]): Promise<T[]> => prisma.$queryRawUnsafe<T[]>(s, ...p) }
  process.on('message', (m: { no: number; task: Task }) => {
    void carry(lane, m.task).then((line) => process.send!({ no: m.no, line }), (e: unknown) => process.send!({ no: m.no, error: String(e instanceof Error ? e.stack ?? e.message : e).slice(0, 1500) }))
  })
  process.on('disconnect', () => process.exit(0))
  process.send!({ ready: true })
}
if (process.send && process.argv[2]?.startsWith('postgres')) void main(process.argv[2])
