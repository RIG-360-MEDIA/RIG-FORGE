// The owner's own model sits the exam: COWORKERS_EXAM_MODEL=dgx. It can only be reached on the computer where its connector
// is open, so the exam then runs there, in one program (inside.ts). The key comes from DGX_API_KEY or from a file that
// COWORKERS_EXAM_DGX_FILE names; of that file only the three DGX_ lines are read. No other service is ever asked instead.
import { readFileSync } from 'node:fs'

import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import { ModelFault, type ModelCaller } from '../../../lib/coworkers/model-door'
import { clockWords, opensAt } from '../../../lib/coworkers/model-hours'
import { outboundFetch } from '../../../lib/coworkers/outbound'
import { DGX_KEY, dgxModel } from '../../../lib/coworkers/own-model'
import { markDown, places } from './line-down'
import type { RealModel } from './model'
import { keepSecret } from './secret'

/** The machine takes 8 questions at once from everybody together. */
export const MOST_AT_ONCE = 6
/** Nothing that waiting helps: the key, the name or the address is wrong. */
export class WrongSetting extends Error {}

type Env = Readonly<Record<string, string | undefined>>
const LINE = /^\s*(DGX_(?:BASE_URL|MODEL|API_KEY))\s*=\s*(.*?)\s*$/gm
export function dgxLines(env: Env): Record<string, string> {
  const file = env.COWORKERS_EXAM_DGX_FILE
  const kept = file ? [...readFileSync(file, 'utf8').matchAll(LINE)].map((m): [string, string] => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]) : []
  return { ...Object.fromEntries(kept), ...Object.fromEntries(['DGX_BASE_URL', 'DGX_MODEL', 'DGX_API_KEY'].flatMap((k) => (env[k]?.trim() ? [[k, env[k]!]] : []))) }
}

const idsIn = (body: string): string[] => {
  try { const v = JSON.parse(body) as { data?: Array<{ id?: unknown }> }; return (v.data ?? []).flatMap((x) => (typeof x.id === 'string' ? [x.id] : [])) } catch { return [] }
}

/** `againMs` and `now` only for tests. */
export function ownModel(env: Env = process.env, o: { againMs?: readonly number[]; now?: () => number } = {}): RealModel {
  const lines = dgxLines(env)
  const found = dgxModel(lines)
  if (!found.ok) throw new WrongSetting(`the model on the DGX cannot be asked, ${found.why}`)
  const m = found.model
  // Its connector is always on this computer. Any other address would hand the key to somebody else.
  if (!['127.0.0.1', '[::1]'].includes(new URL(m.address).hostname)) throw new WrongSetting('DGX_BASE_URL must be the connector on this computer, such as http://localhost:<port>/v1')
  const key = lines.DGX_API_KEY!.trim()
  keepSecret(key)
  const hours = m.settings.hours
  const talk = openAiStyleCaller({ keyFor: async (ref) => (ref === DGX_KEY ? key : null), againMs: o.againMs, now: o.now })
  const inLine = places(MOST_AT_ONCE)
  const call: ModelCaller = (row, ask, signal) => inLine(signal, async () => {
    try {
      return await talk({ ...row, organizationId: '*', address: m.address, remoteModel: m.remoteModel, isPrivate: true, keyRef: DGX_KEY, settings: m.settings }, ask, signal)
    } catch (e) {
      // A job that was stopped is no fault of the machine. A refused key or name says nothing about the model either.
      if (!signal.aborted && e instanceof ModelFault && (e.kind === 'away' || /answered (?:401|403|404)$/.test(e.message))) markDown(e.message)
      throw e
    }
  })
  const offWords = (): string => {
    const off = hours && opensAt(hours, new Date((o.now ?? Date.now)())) !== null
    return off ? `${m.name} is off. It is on from ${clockWords(hours.from)} to ${clockWords(hours.to)}.` : `${m.name} does not answer, though it should be on now. Is its connector window open on this computer?`
  }
  const state = async (): Promise<{ on: true } | { on: false; why: string }> => {
    const res = await outboundFetch(`${m.address}/models`, { signal: AbortSignal.timeout(20_000), httpsOnly: false, maxRedirects: 0, timeoutMs: 15_000, maxBytes: 1024 * 1024, headers: { authorization: `Bearer ${key}` } }, { allowAddress: () => true }).catch(() => null)
    if (!res || res.status === 429 || res.status >= 500) return { on: false, why: offWords() }
    if (res.status === 401 || res.status === 403) throw new WrongSetting(`${m.name} does not take this key`)
    if (res.status !== 200) throw new WrongSetting(`${m.name} answered ${res.status} when asked for its models. Is DGX_BASE_URL right?`)
    const ids = idsIn(res.body.toString('utf8'))
    if (!ids.includes(m.remoteModel)) throw new WrongSetting(`there is no model ${m.remoteModel} on this machine. There are: ${ids.join(', ').slice(0, 200) || 'none'}`)
    return { on: true }
  }
  return { name: m.remoteModel, settings: m.settings, call, reads: m.contextTokens, writes: m.maxOutput, own: { state } }
}
