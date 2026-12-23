/**
 * Our own model on the DGX Spark, as the settings of this computer name it: DGX_BASE_URL, DGX_MODEL, DGX_API_KEY. It can be
 * reached only on a computer where the DGX connector is open. To change the model later, change the settings and its preset.
 */
import type { ModelRow } from './model-door'
import { PRESETS } from './model-settings'

/** The name under which the key is looked up. The key itself never stands in a row. */
export const DGX_KEY = 'dgx'

export function dgxModel(env: Readonly<Record<string, string | undefined>>): { ok: true; model: ModelRow } | { ok: false; why: string } {
  const missing = ['DGX_BASE_URL', 'DGX_MODEL', 'DGX_API_KEY'].filter((k) => !env[k]?.trim())
  if (missing.length > 0) return { ok: false, why: `not set: ${missing.join(', ')}` }
  const url = URL.canParse(env.DGX_BASE_URL!) ? new URL(env.DGX_BASE_URL!) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.search) return { ok: false, why: 'DGX_BASE_URL is not a web address' }
  // "localhost" may be looked up as an address the connector does not listen on.
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  const remote = env.DGX_MODEL!.trim()
  const preset = Object.keys(PRESETS).find((p) => remote.startsWith(p))
  return {
    ok: true,
    model: {
      organizationId: '*', id: 'dgx', name: 'Muse Glimmer on our DGX', remoteModel: remote, address: url.href.replace(/\/+$/, ''), keyRef: DGX_KEY,
      isPrivate: true, workAllowed: true, paidNoTraining: true, contextTokens: 64_000, maxOutput: 16_000, inMicros: BigInt(0), outMicros: BigInt(0),
      marks: ['chat', 'tools', 'pictures'], backupId: null, settings: preset ? PRESETS[preset]! : {},
    },
  }
}
