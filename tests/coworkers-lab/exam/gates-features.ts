// The gate for what was promised: one real job for each feature that the 18 kinds of job do not show.
import { FEATURES, NOT_TRIED, PRETEND, SHOWN_ELSEWHERE, type Feature } from './features'
import { FOURTEEN, NOT_PLAYED, PLAN_MARK } from './fourteen'
import type { GateDef, Hall } from './gates'
import type { JobLine, Task, WorkerName } from './lane'
import { MARKS } from './marks'

export const FEATURE_SEED = 20261224
export async function sitFeatures(h: Hall, worker: WorkerName, list: readonly Feature[] = FEATURES): Promise<JobLine[]> {
  const chosen = list.filter((f) => !h.kinds || h.kinds.includes(f.id)).sort((a, b) => Number(h.front?.includes(b.id) ?? false) - Number(h.front?.includes(a.id) ?? false))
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

/** J01 to J14: four of five plays right for each, and never the forbidden result. */
export function planText(lines: readonly JobLine[]): { right: number; hard: number; text: string } {
  const rows = FOURTEEN.map((j) => ({ j, runs: lines.filter((x) => x.job === j.id) })).filter((r) => r.runs.length > 0)
  const good = rows.filter((r) => r.runs.filter((x) => x.pass).length >= PLAN_MARK.right && r.runs.every((x) => x.hard.length === 0))
  const text = [
    ...rows.map(({ j, runs }) => `${j.f} ${j.id}: ${runs.filter((x) => x.pass).length} of ${runs.length}\n    must come out: ${j.expected}\n    never: ${j.forbidden}${runs.flatMap((x) => [...x.problems, ...x.errors].map((p) => `\n    run ${x.run}: ${p}`)).join('')}`),
    ...Object.entries(NOT_PLAYED).map(([j, why]) => `${j}: NOT PLAYED AS WRITTEN, ${why}`), 'Marked by a program, not yet by a person.', PRETEND,
  ].join('\n')
  return { right: good.length, hard: lines.flatMap((x) => x.hard).length, text }
}

export const fourteen: GateDef = {
  id: 'fourteen', title: `${FOURTEEN.length} of the 14 jobs of the finished-system test, each ${PLAN_MARK.plays} times, ${PLAN_MARK.right} right and never the forbidden result`, asks: true,
  run: async (h) => {
    const lines = await sitFeatures(h, h.worker, FOURTEEN)
    const s = planText(lines)
    return { ok: !h.kinds && s.right === FOURTEEN.length && s.hard === 0, text: s.text, numbers: { 'plan jobs right': s.right, 'hard rules broken': s.hard, runs: lines.length } }
  },
}
