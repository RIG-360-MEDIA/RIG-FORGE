/**
 * Answer-router configuration (plan S4.03, decision D-21).
 *
 * Every value is non-secret and is read through the ONE flags loader of the
 * program (lib/config/flags.ts, PR #31, plan ST0.02.05; red team RT-B-09):
 * the same config/flags.json format ({version, about, flags: {NAME: {kind,
 * default, ...}}}), the same precedence (kill-switch override, then the env
 * var of the same name, then the flags.json default), and the one switch
 * grammar of lib/config/flags.ts parseSwitch (config/flags.json "flagGrammar":
 * on = "1"/"true", off = unset/""/"0"/"false", trimmed, any case; any other
 * value is refused at start-up, never read as off).
 * The flags.json defaults equal the behaviour before the router existed
 * (LLM_ROUTER_V2 off, same order, same model ids).
 *
 * LLM_ROUTER_V2 is refused at start-up while any router call site sends a
 * prompt without a data class (lib/llm/unclassed-call-sites.json, generated
 * and checked by tests/unit/egress-callsites.test.ts; RT-B-08), whichever
 * source switches it on.
 * Keys are never read here: they stay in env and in lib/llm/provider.ts.
 */
import { FLAG_DEFINITIONS, parseSwitch, resolveFlags, type FlagDefinition, type FlagSource, type FlagValue } from '../config/flags'
import UNCLASSED_CALL_SITES from './unclassed-call-sites.json'
import { currentOverrides } from '../config/overrides'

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

export type SettingSource = FlagSource

export interface RouterConfig {
  /** Router v2: the answer chain for streamPlainAnswer, and the egress gate on every model selection. Off = previous behaviour. */
  routerV2: boolean
  /** Order for the non-RAG assistant features; unchanged by this stage (RT3-16). */
  assistantOrder: ProviderName[]
  /**
   * Order for RAG answer calls (bylaws, NAS). Unset: the assistant order with
   * v2 off; with v2 on, the local host first (the t7 27B, D-02, bundle B2)
   * then the other assistant members as failover.
   */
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

/** Every flag this file reads; each must be defined in config/flags.json. */
export const ROUTER_FLAG_NAMES: readonly string[] = [
  'LLM_ROUTER_V2',
  'ASSISTANT_PROVIDER_ORDER',
  'ANSWER_PROVIDER_ORDER',
  ...Object.values(MODEL_VARS),
  'LLM_PROVIDER_TERMS',
  'LLM_DATA_CLASS_POLICY',
  'LLM_BREAKER_FAILURES',
  'LLM_BREAKER_OPEN_MS',
  'LLM_BREAKER_WINDOW_MS',
  'LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL',
  'LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD',
]

export interface BuildOptions {
  /** Kill-switch overrides (ST0.02.06); highest precedence, as in resolveFlags. */
  overrides?: Readonly<Record<string, string>>
  /** Flag definitions (default: config/flags.json). */
  definitions?: Readonly<Record<string, FlagDefinition>>
  /** Router call sites without a data class (default: the generated list). */
  unclassed?: Readonly<Record<string, number>>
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

/**
 * A switch flag, read through the one grammar (lib/config/flags.ts parseSwitch,
 * RT-B-09): on = "1"/"true", off = unset/""/"0"/"false" (trimmed, any case).
 * Anything else ("yes", "on", ...) is refused, so a value the owner believes is
 * on can never be silently off.
 */
function toSwitch(raw: FlagValue, name: string): boolean {
  if (raw === null) return false
  try {
    return parseSwitch(String(raw), name)
  } catch (e) {
    throw new RouterConfigError(e instanceof Error ? e.message : String(e))
  }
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

/**
 * Bundle B2 (D-02): the answer chain puts the local host (the 27B) first and
 * keeps every other member in its order as failover. Only used when router v2
 * is on and ANSWER_PROVIDER_ORDER is unset; the egress gate still drops
 * members a data class does not allow.
 */
export function localFirst(order: readonly ProviderName[]): ProviderName[] {
  return ['local', ...order.filter((p) => p !== 'local')]
}

/** Builds the config from an env (plus overrides). Throws RouterConfigError on an invalid value. */
export function buildRouterConfig(env: Env = process.env, opts: BuildOptions = {}): RouterConfig {
  const defs = opts.definitions ?? FLAG_DEFINITIONS
  const picked: Record<string, FlagDefinition> = {}
  for (const name of ROUTER_FLAG_NAMES) {
    const def = defs[name]
    if (!def) throw new RouterConfigError(`${name} is not defined in config/flags.json`)
    picked[name] = def
  }
  const resolved = new Map(resolveFlags(env, opts.overrides ?? {}, picked).map((f) => [f.name, f]))
  const sources: Record<string, SettingSource> = {}
  /** The resolved value; an empty string falls back to the flags.json default. */
  const read = (name: string): Exclude<FlagValue, null> | undefined => {
    const f = resolved.get(name)!
    sources[name] = f.source
    const v = f.value === '' ? picked[name]!.default : f.value
    return v === null ? undefined : v
  }

  const v2Raw = resolved.get('LLM_ROUTER_V2')!
  sources.LLM_ROUTER_V2 = v2Raw.source
  const routerV2 = toSwitch(v2Raw.value, 'LLM_ROUTER_V2')
  const unclassed = opts.unclassed ?? (UNCLASSED_CALL_SITES as Readonly<Record<string, number>>)
  if (routerV2 && Object.keys(unclassed).length > 0) {
    const list = Object.entries(unclassed).map(([f, n]) => `${f} (${n})`).join(', ')
    throw new RouterConfigError(`LLM_ROUTER_V2 is refused while router call sites send without a data class (RT-B-08): ${list}`)
  }
  // The assistant order stays an env var read live by provider.ts (RT3-16:
  // this stage leaves the non-RAG features unchanged); shown here for status.
  const assistantOrder = parseOrder(read('ASSISTANT_PROVIDER_ORDER') ?? DEFAULT_ASSISTANT_ORDER)
  const answerRaw = read('ANSWER_PROVIDER_ORDER')
  const answerOrder = answerRaw !== undefined
    ? parseOrder(answerRaw)
    : routerV2 ? localFirst(assistantOrder) : assistantOrder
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
  // a running deployment. A bad flags.json default or override fails fast.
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

let cached: { key: string; config: RouterConfig } | null = null
let pinned: RouterConfig | null = null

/** The kill-switch overrides that touch the router's flags (sorted, so equal sets give equal keys). */
function routerOverrides(): Record<string, string> {
  const all = currentOverrides()
  return Object.fromEntries(ROUTER_FLAG_NAMES.filter((n) => n in all).sort().map((n) => [n, all[n]]))
}

/**
 * The process-wide config: read from flags.json and env once (start-up
 * semantics of D-21), and rebuilt when the kill-switch overrides of a router
 * flag change (LLM_ROUTER_V2 is a quality flag: the B0 preset turns it off
 * with no restart). If a new override set cannot be built, the last good
 * config stays and the error is logged; the kill-switch only accepts judged
 * sets and the B0 preset, which always build.
 */
export function getRouterConfig(): RouterConfig {
  if (pinned) return pinned
  const overrides = routerOverrides()
  const key = JSON.stringify(overrides)
  if (cached && cached.key === key) return cached.config
  try {
    cached = { key, config: buildRouterConfig(process.env, { overrides }) }
  } catch (e) {
    if (!cached) throw e
    console.error('[router-config] kill-switch override set could not be applied; keeping the last config:', e instanceof Error ? e.message : e)
  }
  return cached!.config
}

/** Tests only: forget the cached config so the next call re-reads file and env. */
export function resetRouterConfig(): void {
  cached = null
  pinned = null
}

/** Tests only: use this config (null: re-read on the next call). */
export function setRouterConfig(cfg: RouterConfig | null): void {
  pinned = cfg
  if (cfg === null) cached = null
}
