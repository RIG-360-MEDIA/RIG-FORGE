/**
 * Answer-router configuration (plan S4.03, decision D-21).
 *
 * Every value is non-secret and is read once at start-up, in this order:
 *   1. `config/flags.json` (path override: FORGE_FLAGS_FILE), keys named as
 *      the env vars they replace, so a switch is a reviewed PR;
 *   2. the environment (Render env until D-21 is done);
 *   3. the built-in default, which equals the behaviour before the router
 *      existed (LLM_ROUTER_V2 off, same order, same model ids).
 * Keys are never read here: they stay in env and in lib/llm/provider.ts.
 */
import fs from 'node:fs'
import path from 'node:path'

export type ProviderName = 'openai' | 'local' | 'groq' | 'gemini' | 'cerebras'
export const PROVIDER_NAMES: readonly ProviderName[] = ['openai', 'local', 'groq', 'gemini', 'cerebras']

/** Model ids before the router: unchanged so production behaviour does not move on merge. */
export const DEFAULT_MODELS: Readonly<Record<ProviderName, string>> = {
  openai: 'gpt-4.1-mini',
  local: 'forgie',
  groq: 'llama-3.3-70b-versatile',
  gemini: 'gemini-1.5-flash',
  cerebras: 'llama-3.3-70b',
}

export const MODEL_VARS: Readonly<Record<ProviderName, string>> = {
  openai: 'OPENAI_MODEL',
  local: 'LOCAL_LLM_MODEL',
  groq: 'GROQ_MODEL',
  gemini: 'GEMINI_MODEL',
  cerebras: 'CEREBRAS_MODEL',
}

const DEFAULT_ASSISTANT_ORDER = 'openai,local,groq,gemini,cerebras'

export type Tier = 'paid' | 'free' | 'local' | 'unknown'
export interface ProviderTerms {
  tier: Tier
  /** The provider's recorded terms exclude training on our content (D-02 record). */
  noTraining: boolean
  /** Why an undated model id is accepted as pinned (no dated snapshot offered). */
  undatedReason?: string
}

export type EgressPolicy = 'never' | 'local_only' | 'paid_no_training' | 'any_but_free'
export const EGRESS_POLICIES: readonly EgressPolicy[] = ['never', 'local_only', 'paid_no_training', 'any_but_free']

export type SettingSource = 'flags' | 'env' | 'default'

export interface RouterConfig {
  /** Router v2 for RAG answer calls (streamPlainAnswer). Off = previous behaviour. */
  routerV2: boolean
  /** Order for the non-RAG assistant features; unchanged by this stage (RT3-16). */
  assistantOrder: ProviderName[]
  /** Order for RAG answer calls (bylaws, NAS). Defaults to the assistant order. */
  answerOrder: ProviderName[]
  models: Record<ProviderName, string>
  terms: Record<ProviderName, ProviderTerms>
  /** Per data class policy overrides (lib/llm/egress.ts holds the defaults). */
  classPolicies: Record<string, EgressPolicy>
  breaker: { failures: number; openMs: number; windowMs: number | null }
  firstTokenMs: { local: number; cloud: number }
  /** Where each setting came from, for /api/config-status (I-09). */
  sources: Record<string, SettingSource>
  /** Values that were ignored (kept for the start-up log). */
  warnings: string[]
}

type Raw = Record<string, unknown>
type Env = Record<string, string | undefined>

export class RouterConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RouterConfigError'
  }
}

function isPlainObject(v: unknown): v is Raw {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** The flags file, or {} when there is none. A file that is not a JSON object fails fast. */
export function loadFlagsFile(file: string): Raw {
  if (!fs.existsSync(file)) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new RouterConfigError(`${file} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!isPlainObject(parsed)) throw new RouterConfigError(`${file} must hold one JSON object`)
  return parsed
}

export function defaultFlagsPath(env: Env = process.env): string {
  return env.FORGE_FLAGS_FILE?.trim() || path.join(process.cwd(), 'config', 'flags.json')
}

interface Setting {
  value: unknown
  source: SettingSource
}

function setting(name: string, flags: Raw, env: Env): Setting {
  const f = flags[name]
  if (f !== undefined && f !== null && f !== '') return { value: f, source: 'flags' }
  const e = env[name]?.trim()
  if (e) return { value: e, source: 'env' }
  return { value: undefined, source: 'default' }
}

export function parseOrder(raw: unknown): ProviderName[] {
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(',')
  const out: ProviderName[] = []
  for (const item of list) {
    const p = item.trim().toLowerCase()
    if ((PROVIDER_NAMES as readonly string[]).includes(p) && !out.includes(p as ProviderName)) out.push(p as ProviderName)
  }
  return out
}

function toBool(raw: unknown, name: string): boolean {
  if (raw === undefined) return false
  if (typeof raw === 'boolean') return raw
  const s = String(raw).trim().toLowerCase()
  if (s === 'true' || s === '1') return true
  if (s === 'false' || s === '0') return false
  throw new RouterConfigError(`${name} must be true or false, got ${JSON.stringify(raw)}`)
}

function toPositiveInt(raw: unknown, name: string, fallback: number): number {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) throw new RouterConfigError(`${name} must be a positive number, got ${JSON.stringify(raw)}`)
  return Math.floor(n)
}

function toObject(raw: unknown, name: string): Raw {
  if (raw === undefined) return {}
  if (isPlainObject(raw)) return raw
  try {
    const parsed: unknown = JSON.parse(String(raw))
    if (isPlainObject(parsed)) return parsed
  } catch {
    // fall through to the error below
  }
  throw new RouterConfigError(`${name} must be a JSON object`)
}

const TIERS: readonly Tier[] = ['paid', 'free', 'local', 'unknown']

function parseTerms(raw: Raw): Record<ProviderName, ProviderTerms> {
  const out = {} as Record<ProviderName, ProviderTerms>
  for (const p of PROVIDER_NAMES) {
    out[p] = p === 'local' ? { tier: 'local', noTraining: true } : { tier: 'unknown', noTraining: false }
  }
  for (const [name, value] of Object.entries(raw)) {
    if (!(PROVIDER_NAMES as readonly string[]).includes(name)) throw new RouterConfigError(`LLM_PROVIDER_TERMS: unknown provider ${name}`)
    if (!isPlainObject(value)) throw new RouterConfigError(`LLM_PROVIDER_TERMS.${name} must be an object`)
    const tier = value.tier ?? 'unknown'
    if (!(TIERS as readonly unknown[]).includes(tier)) throw new RouterConfigError(`LLM_PROVIDER_TERMS.${name}.tier must be one of ${TIERS.join(', ')}`)
    if (name === 'local' && tier !== 'local') throw new RouterConfigError('LLM_PROVIDER_TERMS.local.tier must be local')
    if (name !== 'local' && tier === 'local') throw new RouterConfigError(`LLM_PROVIDER_TERMS.${name}: only the local host has tier local`)
    const noTraining = value.noTraining ?? value.no_training ?? false
    if (typeof noTraining !== 'boolean') throw new RouterConfigError(`LLM_PROVIDER_TERMS.${name}.noTraining must be true or false`)
    const undated = value.undatedReason ?? value.undated_reason
    out[name as ProviderName] = {
      tier: tier as Tier,
      noTraining,
      ...(typeof undated === 'string' && undated.trim() ? { undatedReason: undated.trim() } : {}),
    }
  }
  return out
}

/** Classes whose policy may never be loosened by config (D-08 NAS local only; ID-gated never). */
const LOCKED_CLASSES: Readonly<Record<string, readonly EgressPolicy[]>> = {
  nas: ['local_only', 'never'],
  id_gated: ['never'],
}

function parseClassPolicies(raw: Raw): Record<string, EgressPolicy> {
  const out: Record<string, EgressPolicy> = {}
  for (const [cls, policy] of Object.entries(raw)) {
    if (!(EGRESS_POLICIES as readonly unknown[]).includes(policy)) {
      throw new RouterConfigError(`LLM_DATA_CLASS_POLICY.${cls} must be one of ${EGRESS_POLICIES.join(', ')}`)
    }
    const locked = LOCKED_CLASSES[cls]
    if (locked && !locked.includes(policy as EgressPolicy)) {
      throw new RouterConfigError(`LLM_DATA_CLASS_POLICY.${cls} may not be loosened to ${String(policy)} (D-08)`)
    }
    out[cls] = policy as EgressPolicy
  }
  return out
}

/** Builds the config from a flags object and an env. Throws RouterConfigError on an invalid value. */
export function buildRouterConfig(flags: Raw, env: Env): RouterConfig {
  const sources: Record<string, SettingSource> = {}
  const read = (name: string): unknown => {
    const s = setting(name, flags, env)
    sources[name] = s.source
    return s.value
  }

  const routerV2 = toBool(read('LLM_ROUTER_V2'), 'LLM_ROUTER_V2')
  // The assistant order stays an env var read live by provider.ts (RT3-16:
  // this stage leaves the non-RAG features unchanged); shown here for status.
  sources.ASSISTANT_PROVIDER_ORDER = env.ASSISTANT_PROVIDER_ORDER?.trim() ? 'env' : 'default'
  const assistantOrder = parseOrder(env.ASSISTANT_PROVIDER_ORDER ?? DEFAULT_ASSISTANT_ORDER)
  const answerRaw = read('ANSWER_PROVIDER_ORDER')
  const answerOrder = answerRaw === undefined ? assistantOrder : parseOrder(answerRaw)
  if (answerRaw !== undefined && answerOrder.length === 0) {
    throw new RouterConfigError('ANSWER_PROVIDER_ORDER names no known provider')
  }

  const models = {} as Record<ProviderName, string>
  for (const p of PROVIDER_NAMES) {
    const v = read(MODEL_VARS[p])
    models[p] = v === undefined ? DEFAULT_MODELS[p] : String(v).trim()
  }

  // The two breaker vars predate this file: an invalid env value kept the
  // default before, and still does (with a warning), so a merge cannot break
  // a running deployment. A bad value in flags.json fails fast.
  const warnings: string[] = []
  const legacyInt = (name: string, fallback: number): number => {
    const raw = read(name)
    if (sources[name] !== 'env') return toPositiveInt(raw, name, fallback)
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
    warnings.push(`${name}=${JSON.stringify(raw)} is not a positive number; using ${fallback}`)
    return fallback
  }
  const windowRaw = read('LLM_BREAKER_WINDOW_MS')
  return {
    routerV2,
    assistantOrder,
    answerOrder,
    models,
    terms: parseTerms(toObject(read('LLM_PROVIDER_TERMS'), 'LLM_PROVIDER_TERMS')),
    classPolicies: parseClassPolicies(toObject(read('LLM_DATA_CLASS_POLICY'), 'LLM_DATA_CLASS_POLICY')),
    breaker: {
      failures: legacyInt('LLM_BREAKER_FAILURES', 3),
      openMs: legacyInt('LLM_BREAKER_OPEN_MS', 30_000),
      windowMs: windowRaw === undefined ? null : toPositiveInt(windowRaw, 'LLM_BREAKER_WINDOW_MS', 60_000),
    },
    firstTokenMs: {
      local: toPositiveInt(read('LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL'), 'LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL', 20_000),
      cloud: toPositiveInt(read('LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD'), 'LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD', 15_000),
    },
    sources,
    warnings,
  }
}

let cached: RouterConfig | null = null

/** The process-wide config, read once (start-up semantics of D-21). */
export function getRouterConfig(): RouterConfig {
  if (!cached) cached = buildRouterConfig(loadFlagsFile(defaultFlagsPath()), process.env)
  return cached
}

/** Tests only: forget the cached config so the next call re-reads file and env. */
export function resetRouterConfig(): void {
  cached = null
}
