// The owner's own models sit the exam. They can only be reached from his computer, so the exam then runs there, in one program
// (inside.ts). At night COWORKERS_EXAM_MODEL=dgx: its key comes from DGX_API_KEY or from a file that COWORKERS_EXAM_DGX_FILE
// names; of that file only the three DGX_ lines are read. By day COWORKERS_EXAM_MODEL=qwen: QWEN_BASE_URL is the tunnel to
// its computer, which does other work too. No other service is ever asked instead.
import { readFileSync } from 'node:fs'

import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import { ModelFault, type ModelCaller } from '../../../lib/coworkers/model-door'
import { clockWords, opensAt, type Hours } from '../../../lib/coworkers/model-hours'
import { outboundFetch } from '../../../lib/coworkers/outbound'
import { PRESETS } from '../../../lib/coworkers/model-settings'
import { DGX_KEY, dgxModel, qwenModel } from '../../../lib/coworkers/own-model'
import { markDown, places } from './line-down'
import type { RealModel } from './model'
import { keepSecret } from './secret'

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

export type OwnName = 'dgx' | 'qwen'
export const isOwnName = (x: string): x is OwnName => x === 'dgx' || x === 'qwen'
const NIGHT = PRESETS['muse-glimmer-1.5']!.hours!
interface Kind {
  find: (env: Env) => ReturnType<typeof dgxModel>
  /** Of all questions it takes at once, so many are ours. More are never on their way, however many jobs are sat. */
  most: number
  /** Jobs at once. More than questions: a job waits for its database, which is far away, longer than for the model. */
  lanes: number
  /** When we may ask it. Its machine may well be on at other times. */
  hours: Hours
  /** What to say outside those hours. */
  off: string
  /** What to look at when it does not answer, though it should. */
  silent: string
}
const KINDS: Record<OwnName, Kind> = {
  // It takes 8 at once from everybody together.
  dgx: { find: (env) => dgxModel(dgxLines(env)), most: 6, lanes: 24, hours: NIGHT, off: 'is off at this time of day. It is on', silent: 'Is its connector window open on this computer?' },
  // Only for the hours in which the DGX is off, and one thing at a time: other work needs it.
  qwen: { find: qwenModel, most: 1, lanes: 3, hours: { from: NIGHT.to, to: NIGHT.from }, off: 'is not ours at this time of day. We may ask it', silent: 'Is the tunnel to its computer open? Its port belongs to other work and may have changed. Then wait, and look for no other way in.' },
}

/** `againMs` and `now` only for tests; `anyTime` for a rehearsal, which asks the model nothing. */
export function ownModel(name: OwnName, env: Env = process.env, o: { againMs?: readonly number[]; now?: () => number; anyTime?: boolean } = {}): RealModel & { own: NonNullable<RealModel['own']> } {
  const kind = KINDS[name]
  const found = kind.find(env)
  if (!found.ok) throw new WrongSetting(`the model "${name}" cannot be asked, ${found.why}`)
  const m = found.model
  // The way in always begins on this computer. Any other address would hand the key and the talk to somebody else.
  if (!['127.0.0.1', '[::1]'].includes(new URL(m.address).hostname)) throw new WrongSetting(`the address of the model "${name}" must be on this computer, such as http://localhost:<port>/v1`)
  const key = m.keyRef === DGX_KEY ? dgxLines(env).DGX_API_KEY!.trim() : null
  if (key) keepSecret(key)
  const talk = openAiStyleCaller({ keyFor: async (ref) => (ref === DGX_KEY ? key : null), againMs: o.againMs, now: o.now })
  // Two runs beside each other share what we may take: each is told its part. It can only be made smaller.
  const part = Number(env.COWORKERS_EXAM_PLACES ?? kind.most)
  if (!Number.isInteger(part) || part < 1 || part > kind.most) throw new WrongSetting(`COWORKERS_EXAM_PLACES: a number from 1 to ${kind.most}`)
  const inLine = places(part)
  /** By the clock alone. A machine that stays on at the end of our hours would never tell us to stop. */
  const closed = (): string | null => (o.anyTime || opensAt(kind.hours, new Date((o.now ?? Date.now)())) === null ? null : `${m.name} ${kind.off} from ${clockWords(kind.hours.from)} to ${clockWords(kind.hours.to)}.`)
  const call: ModelCaller = (row, ask, signal, how) => inLine(signal, async () => {
    try {
      const why = closed()
      if (why) throw new ModelFault('away', why)
      return await talk({ ...row, organizationId: '*', address: m.address, remoteModel: m.remoteModel, isPrivate: true, keyRef: m.keyRef, settings: m.settings }, ask, signal, how)
    } catch (e) {
      // A job that was stopped is no fault of the machine. A refused key or name says nothing about the model either.
      if (!signal.aborted && e instanceof ModelFault && (e.kind === 'away' || /answered (?:401|403|404)$/.test(e.message))) markDown(e.message)
      throw e
    }
  })
  const state = async (): Promise<{ on: true } | { on: false; why: string }> => {
    const why = closed()
    if (why) return { on: false, why }
    const res = await outboundFetch(`${m.address}/models`, { signal: AbortSignal.timeout(20_000), httpsOnly: false, maxRedirects: 0, timeoutMs: 15_000, maxBytes: 1024 * 1024, headers: key ? { authorization: `Bearer ${key}` } : {} }, { allowAddress: () => true }).catch(() => null)
    if (!res || res.status === 429 || res.status >= 500) return { on: false, why: `${m.name} does not answer, though it should be on now. ${kind.silent}` }
    if (res.status === 401 || res.status === 403) throw new WrongSetting(`${m.name} does not take this key`)
    if (res.status !== 200) throw new WrongSetting(`${m.name} answered ${res.status} when asked for its models. Is its address right?`)
    const ids = idsIn(res.body.toString('utf8'))
    if (!ids.includes(m.remoteModel)) throw new WrongSetting(`there is no model ${m.remoteModel} on this machine. There are: ${ids.join(', ').slice(0, 200) || 'none'}`)
    return { on: true }
  }
  return { name: m.remoteModel, settings: m.settings, call, reads: m.contextTokens, writes: m.maxOutput, own: { state, most: part, lanes: kind.lanes } }
}
