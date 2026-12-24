// One setting turns the exam from scripted workers to a real model: COWORKERS_EXAM_MODEL=<address>#<model name>#<preset>,
// such as http://192.0.2.10:8000/v1#some-model#qwen3.8, or `dgx` or `qwen` for the owner's own ones (own.ts). Without
// it everything runs with the scripted workers.
import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import type { ModelCaller, ModelRow } from '../../../lib/coworkers/model-door'
import { modelSettings, PRESETS, thinkingRoom, type ModelSettings } from '../../../lib/coworkers/model-settings'
import { MARKS } from './marks'
import { isOwnName, ownModel } from './own'

export interface RealModel {
  name: string
  settings: ModelSettings
  /** As the model door asks it: the room for thinking is already in the ask. */
  call: ModelCaller
  /** How much it reads and writes at once. */
  reads: number
  writes: number
  /** Only the owner's own models: is it on, and how many questions at once are ours? Such a model sits the exam in one program, and goes on later where it stopped. */
  own?: { most: number; /** Jobs at once, at most. */ lanes: number; state: () => Promise<{ on: true } | { on: false; why: string }> }
}

export function realModel(setting = process.env.COWORKERS_EXAM_MODEL, env: Readonly<Record<string, string | undefined>> = process.env): RealModel | null {
  if (!setting) return null
  if (isOwnName(setting)) return ownModel(setting, env)
  const [address, name, preset] = setting.split('#')
  if (!address || !name || !URL.canParse(address)) throw new Error(`COWORKERS_EXAM_MODEL must look like http://address/v1#model#preset, or be dgx or qwen`)
  if (preset && !(preset in PRESETS)) throw new Error(`no such preset: ${preset}. There are: ${Object.keys(PRESETS).join(', ')}`)
  const settings = modelSettings.parse(preset ? PRESETS[preset] : {})
  const talk = openAiStyleCaller({ keyFor: async () => null })
  // Only our own machines: an exam with a paid service needs a budget, and that is a decision of its own.
  return { name, settings, reads: MARKS.contextTokens, writes: MARKS.maxOutput, call: (row, ask, signal) => talk({ ...row, address, remoteModel: name, isPrivate: true, keyRef: null, settings }, ask, signal) }
}
/** For a question outside a job. The model door is not there, so the room for thinking is added here. */
export const direct = (m: RealModel): ModelCaller => (row, ask, signal) => m.call(row, { ...ask, maxOutput: ask.maxOutput + thinkingRoom(m.settings, ask.think) }, signal)
/** For questions outside a job, where no database row stands behind the model. */
export const bareRow = (settings: ModelSettings = {}): ModelRow => ({
  organizationId: '*', id: 'exam', name: 'Exam', remoteModel: 'exam', address: 'http://exam.local', keyRef: null, isPrivate: true, workAllowed: true, paidNoTraining: false,
  contextTokens: MARKS.contextTokens, maxOutput: MARKS.maxOutput, inMicros: BigInt(0), outMicros: BigInt(0), marks: ['chat', 'tools'], settings,
} as unknown as ModelRow)
