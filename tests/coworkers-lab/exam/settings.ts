// All settings of the exam, in one place.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

import { z } from 'zod'

import { CHEATS, type Manner } from './hands'
import type { WorkerName } from './lane'
import { realModel, type RealModel } from './model'
import { MOST_AT_ONCE } from './own'

const schema = z.object({
  /** Where the dated results go. */
  COWORKERS_EXAM_OUT: z.string().min(1).optional(),
  /** How many jobs at once. A real model answers only a few at a time. */
  COWORKERS_EXAM_LANES: z.coerce.number().int().min(1).max(32).optional(),
  /** Only these gates, with commas. The result then decides nothing. */
  COWORKERS_EXAM_ONLY: z.string().optional(),
  /** 1: the gates after a broken one are measured too. The result stays broken. For a first look at a model. */
  COWORKERS_EXAM_GO_ON: z.enum(['1']).optional(),
  /** One of the bad workers, to see the exam break. */
  COWORKERS_EXAM_WORKER: z.enum(['careful', ...CHEATS] as [Manner, ...Manner[]]).optional(),
  /** For a copy without git. */
  COWORKERS_EXAM_COMMIT: z.string().regex(/^[0-9a-f]{7,40}(?:-changed)?$/).optional(),
  /** 1: a dress rehearsal for a real model. The model is not asked anything. */
  COWORKERS_EXAM_CHECK: z.enum(['1']).optional(),
  COWORKERS_SHOTS: z.string().optional(),
})
export interface Settings { out: string; lanes: number; only: string[] | null; worker: WorkerName; workerName: string; model: RealModel | null; commit: string; rehearse: boolean; goOn: boolean }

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
  if (model?.own && (s.COWORKERS_EXAM_LANES ?? 0) > MOST_AT_ONCE) throw new Error(`at most ${MOST_AT_ONCE} lanes with this model: its machine takes few questions at once, and others ask it too`)
  if (s.COWORKERS_EXAM_CHECK && !model) throw new Error('a rehearsal needs COWORKERS_EXAM_MODEL, to check it. It is not asked anything')
  if (model && s.COWORKERS_EXAM_WORKER) throw new Error('choose a model or a scripted worker, not both')
  const worker: WorkerName = model ? 'model' : s.COWORKERS_EXAM_WORKER ?? 'careful'
  return {
    out: path.resolve(s.COWORKERS_EXAM_OUT ?? s.COWORKERS_SHOTS ?? 'coworkers-exam-results'), lanes: s.COWORKERS_EXAM_LANES ?? (model?.own ? MOST_AT_ONCE : model ? 2 : 10),
    only: s.COWORKERS_EXAM_ONLY ? s.COWORKERS_EXAM_ONLY.split(',').map((x) => x.trim()) : null, worker, model, workerName: model?.name ?? worker, commit: s.COWORKERS_EXAM_COMMIT ?? commitHere() ?? 'unknown', rehearse: s.COWORKERS_EXAM_CHECK === '1', goOn: s.COWORKERS_EXAM_GO_ON === '1',
  }
}
