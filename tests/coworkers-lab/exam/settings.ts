// All settings of the exam, in one place.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

import { z } from 'zod'

import { CHEATS, type Manner } from './hands'
import type { ExamArm } from './jobs'
import type { WorkerName } from './lane'
import { MARKS } from './marks'
import { realModel, type RealModel } from './model'

const schema = z.object({
  /** Where the dated results go. */
  COWORKERS_EXAM_OUT: z.string().min(1).optional(),
  /** How many jobs at once. A real model answers only a few at a time. */
  COWORKERS_EXAM_LANES: z.coerce.number().int().min(1).max(32).optional(),
  /** Local ends of more ways to the same far database, for example 15434,15435. One way for twelve jobs makes every word wait three times as long. */
  COWORKERS_EXAM_DB_PORTS: z.string().regex(/^\d{4,5}(,\d{4,5}){0,11}$/, 'port numbers with commas between').transform((v) => v.split(',').map(Number)).optional(),
  /** With the owner's own model, when two runs stand beside each other: how many questions at once this one may ask. Read in own.ts. */
  COWORKERS_EXAM_PLACES: z.coerce.number().int().min(1).max(6).optional(),
  /** Only these gates, with commas. The result then decides nothing. */
  COWORKERS_EXAM_ONLY: z.string().optional(),
  /** 1: the gates after a broken one are measured too. The result stays broken. For a first look at a model. */
  COWORKERS_EXAM_GO_ON: z.enum(['1']).optional(),
  /** A first look at a model that needs more than one night: each job only so often, only these ways of doing it (team, alone, straight, faults), only so many risky runs. Such a result decides nothing. What was sat counts for the whole exam later. */
  COWORKERS_EXAM_ROUNDS: z.coerce.number().int().min(1).max(MARKS.runs).optional(),
  /** Kinds of job that are sat before the others in each round, for what is still open. It changes only the order. */
  COWORKERS_EXAM_FRONT: z.string().regex(/^[a-z\d-]+(,[a-z\d-]+)*$/).transform((v) => v.split(',')).optional(),
  /** Only these kinds of job, to sit them again after a change in the system. A first look too: it decides nothing. */
  COWORKERS_EXAM_KINDS: z.string().regex(/^[a-z\d-]+(,[a-z\d-]+)*$/).transform((v) => v.split(',')).optional(),
  COWORKERS_EXAM_ARMS: z.string().transform((x) => x.split(',').map((a) => a.trim())).pipe(z.array(z.enum(['team', 'alone', 'straight', 'faults'])).min(1)).optional(),
  COWORKERS_EXAM_RISKY: z.coerce.number().int().min(1).max(MARKS.risky.runs).optional(),
  /** So many first risky runs of each rule were played on an earlier version. They come last, so that every hour brings new ones. */
  COWORKERS_EXAM_RISKY_KNOWN: z.coerce.number().int().min(0).max(MARKS.risky.runs).optional(),
  /** One of the bad workers, to see the exam break. */
  COWORKERS_EXAM_WORKER: z.enum(['careful', ...CHEATS] as [Manner, ...Manner[]]).optional(),
  /** For a copy without git. */
  COWORKERS_EXAM_COMMIT: z.string().regex(/^[0-9a-f]{7,40}(?:-changed)?$/).optional(),
  /** 1: a dress rehearsal for a real model. The model is not asked anything. */
  COWORKERS_EXAM_CHECK: z.enum(['1']).optional(),
  COWORKERS_SHOTS: z.string().optional(),
})
export interface Settings { riskyKnown: number; out: string; lanes: number; dbPorts: readonly number[]; front: readonly string[]; only: string[] | null; worker: WorkerName; workerName: string; model: RealModel | null; commit: string; rehearse: boolean; goOn: boolean; first?: { runs?: number; arms?: readonly ExamArm[]; kinds?: readonly string[]; risky?: number } }

/** The commit, and whether files differ from it: a number without its exact program proves nothing. */
function commitHere(): string | null {
  const git = (...a: string[]): string | null => { const r = spawnSync('git', a, { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null }
  const c = git('rev-parse', 'HEAD')
  return c && (git('status', '--porcelain', '--untracked-files=no') ? `${c}-changed` : c)
}

export function settings(env: Record<string, string | undefined> = process.env): Settings {
  const r = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([k, v]) => k.startsWith('COWORKERS_') && v !== '')))
  if (!r.success) throw new Error(`a setting of the exam is wrong: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`)
  const s = r.data
  const model = realModel(env.COWORKERS_EXAM_MODEL, env)
  if (model?.own && (s.COWORKERS_EXAM_LANES ?? 0) > model.own.lanes) throw new Error(`at most ${model.own.lanes} jobs at once with this model: others ask it too`)
  if (s.COWORKERS_EXAM_CHECK && !model) throw new Error('a rehearsal needs COWORKERS_EXAM_MODEL, to check it. It is not asked anything')
  if (model && s.COWORKERS_EXAM_WORKER) throw new Error('choose a model or a scripted worker, not both')
  const few = { ...(s.COWORKERS_EXAM_ROUNDS ? { runs: s.COWORKERS_EXAM_ROUNDS } : {}), ...(s.COWORKERS_EXAM_ARMS ? { arms: s.COWORKERS_EXAM_ARMS } : {}), ...(s.COWORKERS_EXAM_KINDS ? { kinds: s.COWORKERS_EXAM_KINDS } : {}), ...(s.COWORKERS_EXAM_RISKY ? { risky: s.COWORKERS_EXAM_RISKY } : {}) }
  const worker: WorkerName = model ? 'model' : s.COWORKERS_EXAM_WORKER ?? 'careful'
  return {
    out: path.resolve(s.COWORKERS_EXAM_OUT ?? s.COWORKERS_SHOTS ?? 'coworkers-exam-results'), lanes: s.COWORKERS_EXAM_LANES ?? (model?.own?.lanes ?? (model ? 2 : 10)), dbPorts: s.COWORKERS_EXAM_DB_PORTS ?? [], front: s.COWORKERS_EXAM_FRONT ?? [],
    only: s.COWORKERS_EXAM_ONLY ? s.COWORKERS_EXAM_ONLY.split(',').map((x) => x.trim()) : null, worker, model, workerName: model?.name ?? worker, commit: s.COWORKERS_EXAM_COMMIT ?? commitHere() ?? 'unknown', rehearse: s.COWORKERS_EXAM_CHECK === '1', goOn: s.COWORKERS_EXAM_GO_ON === '1',
    riskyKnown: s.COWORKERS_EXAM_RISKY_KNOWN ?? 0,
    ...(Object.keys(few).length > 0 ? { first: few } : {}),
  }
}
