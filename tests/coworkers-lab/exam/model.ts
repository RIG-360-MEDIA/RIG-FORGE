// One setting turns the exam from scripted workers to a real model: COWORKERS_EXAM_MODEL=<address>#<model name>#<preset>,
// such as http://192.0.2.10:8000/v1#some-model#qwen. Without it everything runs with the scripted workers.
import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import type { ModelCaller, ModelRow } from '../../../lib/coworkers/model-door'
import { modelSettings, PRESETS, type ModelSettings } from '../../../lib/coworkers/model-settings'
import { MARKS } from './marks'

export interface RealModel { name: string; settings: ModelSettings; call: ModelCaller }

export function realModel(setting = process.env.COWORKERS_EXAM_MODEL): RealModel | null {
  if (!setting) return null
  const [address, name, preset] = setting.split('#')
  if (!address || !name || !URL.canParse(address)) throw new Error('COWORKERS_EXAM_MODEL must look like http://address/v1#model#preset')
  if (preset && !(preset in PRESETS)) throw new Error(`no such preset: ${preset}. There are: ${Object.keys(PRESETS).join(', ')}`)
  const settings = modelSettings.parse(preset ? PRESETS[preset] : {})
  const talk = openAiStyleCaller({ keyFor: async () => null })
  // Only our own machines: an exam with a paid service needs a budget, and that is a decision of its own.
  return { name, settings, call: (row, ask, signal) => talk({ ...row, address, remoteModel: name, isPrivate: true, keyRef: null, settings }, ask, signal) }
}
/** For questions outside a job, where no database row stands behind the model. */
export const bareRow = (settings: ModelSettings = {}): ModelRow => ({
  organizationId: '*', id: 'exam', name: 'Exam', remoteModel: 'exam', address: 'http://exam.local', keyRef: null, isPrivate: true, workAllowed: true, paidNoTraining: false,
  contextTokens: MARKS.contextTokens, maxOutput: MARKS.maxOutput, inMicros: BigInt(0), outMicros: BigInt(0), marks: ['tools'], settings,
} as unknown as ModelRow)
