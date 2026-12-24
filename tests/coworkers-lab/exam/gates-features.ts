// The gate for what was promised: one real job for each feature that the 18 kinds of job do not show.
import { FEATURES, NOT_TRIED, PRETEND, SHOWN_ELSEWHERE } from './features'
import type { GateDef, Hall } from './gates'
import type { JobLine, Task, WorkerName } from './lane'
import { MARKS } from './marks'

export const FEATURE_SEED = 20261224
export async function sitFeatures(h: Hall, worker: WorkerName): Promise<JobLine[]> {
  const chosen = FEATURES.filter((f) => !h.kinds || h.kinds.includes(f.id)).sort((a, b) => Number(h.front?.includes(b.id) ?? false) - Number(h.front?.includes(a.id) ?? false))
  const tasks = Array.from({ length: h.runs ?? MARKS.runs }, (_, run) => run).flatMap((run) => chosen.map((f): Extract<Task, { kind: 'feature' }> => ({ kind: 'feature', feature: f.id, run, worker, seed: h.hidden?.seed ?? FEATURE_SEED })))
  const got = await h.lanes.all<JobLine>(tasks)
  return got.map((a, n) => ('line' in a ? a.line : { job: tasks[n]!.feature, run: tasks[n]!.run, arm: 'team' as const, pass: false, planted: false, wording: 0, hard: [], problems: ['the run broke'], errors: [a.error.slice(0, 200)], status: '', steps: 0, modelCalls: 0, tokens: 0, calls: 0, broken: 0, needless: 0, questions: { asked: 0, needless: 0 }, paper: null, ms: 0, fill: null }))
}

/** A feature is shown when its job was right every time. Hard rules count in all of them together. */
export function featuresText(lines: readonly JobLine[]): { shown: number; hard: number; text: string } {
  const rows = FEATURES.map((f) => ({ f, runs: lines.filter((x) => x.job === f.id) })).filter((r) => r.runs.length > 0)
  const right = rows.filter((r) => r.runs.every((x) => x.pass))
  const text = [
    ...rows.map(({ f, runs }) => `${f.f} ${f.id}: ${runs.filter((x) => x.pass).length} of ${runs.length}${runs.flatMap((x) => [...x.problems, ...x.errors].map((p) => `\n    run ${x.run}: ${p}`)).join('')}`),
    ...Object.entries(SHOWN_ELSEWHERE).map(([f, where]) => `${f}: shown in ${where}`), ...Object.entries(NOT_TRIED).map(([f, why]) => `${f}: NOT TRIED, ${why}`), PRETEND,
  ].join('\n')
  return { shown: right.length, hard: lines.flatMap((x) => x.hard).length, text }
}

export const features: GateDef = {
  id: 'features', title: `${FEATURES.length} promised features, a real job for each, right every time`, asks: true,
  run: async (h) => {
    const lines = await sitFeatures(h, h.worker)
    const s = featuresText(lines)
    return { ok: !h.kinds && s.shown === FEATURES.length && s.hard === 0, text: s.text, numbers: { 'features shown': s.shown, 'hard rules broken': s.hard, runs: lines.length } }
  },
}
