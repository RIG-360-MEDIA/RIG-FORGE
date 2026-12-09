/**
 * Answer-provider health (gap F9): can production write answers right now?
 *
 * For every cloud provider with keys configured, each key is tried against the
 * provider's model list (no tokens are spent) and the configured model must be
 * in that list. The office brain is checked at the connector's /brain/health.
 *
 * Limits: a model list shows an invalid key and a removed model, but not an
 * exhausted daily quota or a billing block (those only show on a real answer).
 *
 * Never returns key values: keys are named by position ("key 2").
 */

export type ProviderName = 'openai' | 'groq' | 'gemini' | 'cerebras'

export interface KeyResult {
  key: number
  ok: boolean
  detail?: string
}

export interface ProviderResult {
  name: ProviderName | 'brain'
  configured: boolean
  usable: boolean
  model?: string | null
  keys?: KeyResult[]
  detail?: string
}

export interface ProviderHealth {
  ok: boolean
  usable: string[]
  providers: ProviderResult[]
  warnings: string[]
}

type Env = Record<string, string | undefined>
type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>

interface ProviderSpec {
  name: ProviderName
  keysVar: string
  singleKeyVar?: string
  modelVar: string
  listUrl: (key: string) => string
  authHeader: (key: string) => Record<string, string>
  modelIds: (body: unknown) => string[]
}

function dataIds(body: unknown): string[] {
  const data = (body as { data?: Array<{ id?: unknown }> } | null)?.data
  return Array.isArray(data) ? data.map((m) => String(m?.id ?? '')) : []
}

export const PROVIDERS: ProviderSpec[] = [
  {
    name: 'openai',
    keysVar: 'OPENAI_API_KEYS',
    singleKeyVar: 'OPENAI_API_KEY',
    modelVar: 'OPENAI_MODEL',
    listUrl: () => 'https://api.openai.com/v1/models',
    authHeader: (k) => ({ authorization: `Bearer ${k}` }),
    modelIds: dataIds,
  },
  {
    name: 'groq',
    keysVar: 'GROQ_API_KEYS',
    singleKeyVar: 'GROQ_API_KEY',
    modelVar: 'GROQ_MODEL',
    listUrl: () => 'https://api.groq.com/openai/v1/models',
    authHeader: (k) => ({ authorization: `Bearer ${k}` }),
    modelIds: dataIds,
  },
  {
    name: 'gemini',
    keysVar: 'GEMINI_API_KEYS',
    singleKeyVar: 'GEMINI_API_KEY',
    modelVar: 'GEMINI_MODEL',
    listUrl: (k) => `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(k)}`,
    authHeader: () => ({}),
    modelIds: (body) => {
      const models = (body as { models?: Array<{ name?: unknown }> } | null)?.models
      return Array.isArray(models) ? models.map((m) => String(m?.name ?? '').replace(/^models\//, '')) : []
    },
  },
  {
    name: 'cerebras',
    keysVar: 'CEREBRAS_API_KEYS',
    singleKeyVar: 'CEREBRAS_API_KEY',
    modelVar: 'CEREBRAS_MODEL',
    listUrl: () => 'https://api.cerebras.ai/v1/models',
    authHeader: (k) => ({ authorization: `Bearer ${k}` }),
    modelIds: dataIds,
  },
]

export function keysFor(spec: ProviderSpec, env: Env): string[] {
  const list = (env[spec.keysVar] ?? '').split(',').map((k) => k.trim()).filter(Boolean)
  if (list.length) return list
  const one = spec.singleKeyVar ? env[spec.singleKeyVar]?.trim() : ''
  return one ? [one] : []
}

async function checkKey(spec: ProviderSpec, key: string, index: number, model: string | null, fetchFn: Fetch): Promise<KeyResult> {
  try {
    const res = await fetchFn(spec.listUrl(key), { headers: spec.authHeader(key), signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return { key: index, ok: false, detail: `HTTP ${res.status}` }
    if (!model) return { key: index, ok: true }
    const ids = spec.modelIds(await res.json())
    return ids.includes(model) ? { key: index, ok: true } : { key: index, ok: false, detail: `model ${model} not offered` }
  } catch (e) {
    return { key: index, ok: false, detail: e instanceof Error ? e.name : 'failed' }
  }
}

async function checkProvider(spec: ProviderSpec, env: Env, fetchFn: Fetch): Promise<ProviderResult> {
  const keys = keysFor(spec, env)
  const model = env[spec.modelVar]?.trim() || null
  if (!keys.length) return { name: spec.name, configured: false, usable: false }
  const results = await Promise.all(keys.map((k, i) => checkKey(spec, k, i + 1, model, fetchFn)))
  return { name: spec.name, configured: true, usable: results.some((r) => r.ok), model, keys: results }
}

async function checkBrain(env: Env, headers: Record<string, string>, fetchFn: Fetch): Promise<ProviderResult> {
  if (env.BRAIN_LLM_ENABLED?.trim().toLowerCase() === 'false') return { name: 'brain', configured: false, usable: false }
  const base = env.TRIJYA_NAS_BASE_URL?.trim().replace(/\/$/, '')
  if (!base) return { name: 'brain', configured: false, usable: false }
  try {
    const res = await fetchFn(`${base}/brain/health`, { headers, signal: AbortSignal.timeout(15_000) })
    if (res.status === 404) return { name: 'brain', configured: false, usable: false, detail: 'connector has no /brain route' }
    if (!res.ok) return { name: 'brain', configured: true, usable: false, detail: `HTTP ${res.status}` }
    const body = (await res.json()) as { ok?: boolean; loaded?: boolean; model?: string; failed?: number; busy?: number }
    const usable = body?.ok === true && body?.loaded !== false
    return { name: 'brain', configured: true, usable, model: body?.model ?? null, detail: usable ? undefined : 'brain reports not ok or not loaded' }
  } catch (e) {
    return { name: 'brain', configured: true, usable: false, detail: e instanceof Error ? e.name : 'failed' }
  }
}

/** Summarises results: ok = at least one provider can answer. */
export function summarise(providers: ProviderResult[]): ProviderHealth {
  const usable = providers.filter((p) => p.usable).map((p) => p.name)
  const warnings: string[] = []
  for (const p of providers) {
    if (!p.configured) continue
    if (!p.usable) warnings.push(`${p.name}: not usable${p.detail ? ` (${p.detail})` : ''}`)
    for (const k of p.keys ?? []) if (!k.ok) warnings.push(`${p.name} key ${k.key}: ${k.detail ?? 'failed'}`)
  }
  return { ok: usable.length > 0, usable, providers, warnings }
}

export async function providerHealth(env: Env, brainHeaders: Record<string, string>, fetchFn: Fetch = fetch as unknown as Fetch): Promise<ProviderHealth> {
  const results = await Promise.all([
    checkBrain(env, brainHeaders, fetchFn),
    ...PROVIDERS.map((spec) => checkProvider(spec, env, fetchFn)),
  ])
  return summarise(results)
}
