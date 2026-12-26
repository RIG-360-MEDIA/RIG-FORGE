/**
 * Our own models. The one on the DGX Spark, as the settings of this computer name it: DGX_BASE_URL, DGX_MODEL, DGX_API_KEY. It can be
 * reached only on a computer where the DGX connector is open. To change the model later, change the settings and its preset.
 */
import type { ModelRow } from './model-door'
import { hoursSchema, type Hours } from './model-hours'
import { PRESETS, type ModelSettings } from './model-settings'

/** The name under which the key is looked up. The key itself never stands in a row. */
export const DGX_KEY = 'dgx'

/**
 * Qwen 3.8 27B on one of our own computers, for the hours in which the DGX is off: QWEN_BASE_URL, QWEN_MODEL. It has no key
 * and other work uses it too, so it is asked one thing at a time. It is started without thinking, and with little room:
 * what its machine says it reads is asked for as well, and the smaller number counts.
 */
export function qwenModel(env: Readonly<Record<string, string | undefined>>): { ok: true; model: ModelRow } | { ok: false; why: string } {
  const missing = ['QWEN_BASE_URL', 'QWEN_MODEL'].filter((k) => !env[k]?.trim())
  if (missing.length > 0) return { ok: false, why: `not set: ${missing.join(', ')}` }
  const url = webAddress(env.QWEN_BASE_URL!)
  if (!url) return { ok: false, why: 'QWEN_BASE_URL is not a web address' }
  const [context, atOnce] = [whole(env.QWEN_CONTEXT, 16_000), whole(env.QWEN_AT_ONCE, 1)]
  if (context === null || context < 8_000 || atOnce === null || atOnce < 1) return { ok: false, why: 'QWEN_CONTEXT and QWEN_AT_ONCE must be whole numbers, at least 8000 and 1' }
  const { plain } = PRESETS['qwen3.8']!
  return {
    ok: true,
    model: {
      organizationId: '*', id: 'qwen-own', name: 'Qwen 3.8 on our own computer', remoteModel: env.QWEN_MODEL!.trim(), address: url, keyRef: null,
      isPrivate: true, workAllowed: true, paidNoTraining: true, contextTokens: context, maxOutput: Math.min(12_000, Math.floor(context / 4)), inMicros: BigInt(0), outMicros: BigInt(0),
      marks: ['chat', 'tools'], backupId: null, settings: { plain, atOnce },
    },
  }
}

const whole = (text: string | undefined, plain: number): number | null => (text?.trim() ? (/^\d{1,7}$/.test(text.trim()) ? Number(text) : null) : plain)

/** "localhost" may be looked up as an address the connector does not listen on. */
function webAddress(text: string): string | null {
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.search) return null
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  return url.href.replace(/\/+$/, '')
}

/** `DGX_HOURS`: "always", or from and to such as "18:07-08:55". Left out: the hours it had when it was set up. False: cannot be read. */
function hoursFrom(text: string | undefined): Hours | 'always' | null | false {
  const t = text?.trim()
  if (!t) return null
  if (t === 'always') return t
  const [from, to] = t.split('-')
  const read = hoursSchema.safeParse({ from, to })
  return read.success ? read.data : false
}

export function dgxModel(env: Readonly<Record<string, string | undefined>>): { ok: true; model: ModelRow } | { ok: false; why: string } {
  const missing = ['DGX_BASE_URL', 'DGX_MODEL', 'DGX_API_KEY'].filter((k) => !env[k]?.trim())
  if (missing.length > 0) return { ok: false, why: `not set: ${missing.join(', ')}` }
  const url = webAddress(env.DGX_BASE_URL!)
  if (!url) return { ok: false, why: 'DGX_BASE_URL is not a web address' }
  const remote = env.DGX_MODEL!.trim()
  const preset = Object.keys(PRESETS).find((p) => remote.startsWith(p))
  const hours = hoursFrom(env.DGX_HOURS)
  if (hours === false) return { ok: false, why: 'DGX_HOURS must be "always", or from and to such as 18:07-08:55' }
  const { hours: usual, ...settings }: ModelSettings = preset ? PRESETS[preset]! : {}
  const on = hours === 'always' ? undefined : hours ?? usual
  return {
    ok: true,
    model: {
      organizationId: '*', id: 'dgx', name: 'Muse Glimmer on our DGX', remoteModel: remote, address: url, keyRef: DGX_KEY,
      isPrivate: true, workAllowed: true, paidNoTraining: true, contextTokens: 64_000, maxOutput: 16_000, inMicros: BigInt(0), outMicros: BigInt(0),
      marks: ['chat', 'tools', 'pictures'], backupId: null, settings: on ? { ...settings, hours: on } : settings,
    },
  }
}
