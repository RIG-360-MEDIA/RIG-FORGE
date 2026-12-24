/**
 * May this job use this model, and if not, why. One answer for everybody: the door asks before each call, the start of a job
 * before it chooses, and the page before it offers. A second copy of this rule would sooner or later say something else.
 */
import { modelMayRead, type Label, type ModelPlacement } from './labels'

/** What a coworker needs a model to be tested for. */
export type Need = 'tools' | 'browser' | 'desktop'
export type ModelNo =
  | 'model-not-available' | 'switched-off' | 'not-for-you' | 'identity-content' | 'private-content' | 'work-content-not-allowed'
  | 'no-model-for-pictures' | 'not-tested-for-tools' | 'not-tested-for-browser' | 'not-tested-for-desktop'

export interface ModelFacts extends ModelPlacement {
  enabled: boolean
  /** Stopped with a switch, for everybody or for this coworker. */
  off: boolean
  /** The admin gives it to this person. */
  forYou: boolean
  marks: readonly string[]
  /** Marks whose last exam it did not pass. */
  failed: readonly string[]
}
export interface Wanted { label: Label; needs: readonly Need[]; /** A picture goes along. */ picture?: boolean }

/** Tools that act in a browser or a program. Reading a page needs no exam. */
const ACTS: Readonly<Record<string, Need>> = { forms: 'browser', site: 'browser', recipe: 'browser', apps: 'desktop' }
/** Names as `tool.action`, `tool.*` or `tool__action`. */
export function needsOf(tools: readonly string[]): Need[] {
  if (tools.length === 0) return []
  const groups = new Set(tools.map((t) => t.split(/\.|__/)[0]!))
  return ['tools', ...new Set(Object.keys(ACTS).filter((g) => groups.has(g)).map((g) => ACTS[g]!))]
}

/**
 * Acting in a browser or a program needs a passed exam (M04). Models on RIG's own machines work while their exam has not
 * been taken yet, because RIG chose them; once an exam is failed, they stop acting too.
 */
export const maySee = (m: ModelFacts): boolean => m.marks.includes('pictures')
export const mayAct = (m: ModelFacts, need: 'browser' | 'desktop'): boolean => m.marks.includes(need) || (m.isPrivate && !m.failed.includes(need))

export function whyNotModel(m: ModelFacts | null, job: Wanted): ModelNo | null {
  if (!m?.enabled) return 'model-not-available'
  if (m.off) return 'switched-off'
  if (!m.forYou) return 'not-for-you'
  const read = modelMayRead(job.label, m)
  if (!read.ok) return read.reason
  // Pictures of a screen can show anything, so they never go outside, whatever the job holds.
  if (job.picture && !m.isPrivate) return 'private-content'
  if (job.picture && !maySee(m)) return 'no-model-for-pictures'
  if (job.needs.includes('tools') && !m.marks.includes('tools')) return 'not-tested-for-tools'
  if (job.needs.includes('browser') && !mayAct(m, 'browser')) return 'not-tested-for-browser'
  if (job.needs.includes('desktop') && !mayAct(m, 'desktop')) return 'not-tested-for-desktop'
  return null
}

/** After "it is not used:" and under a grey line in the picker. */
export const WHY_NOT: Readonly<Record<ModelNo, string>> = {
  'model-not-available': 'It is not on the list any more.',
  'switched-off': 'It was stopped by an admin.',
  'not-for-you': 'Your admin gives it to other people only.',
  'identity-content': 'This job holds an identity document. No model may read it.',
  'private-content': 'It is outside our office and this job holds private content.',
  'work-content-not-allowed': 'It is outside our office and your firm has not allowed it for work content.',
  'no-model-for-pictures': 'It cannot see pictures.',
  'not-tested-for-tools': 'It is not tested for working with tools.',
  'not-tested-for-browser': 'It has not passed the exam for working in a browser.',
  'not-tested-for-desktop': 'It has not passed the exam for working in programs.',
}
