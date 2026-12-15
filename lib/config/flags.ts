/**
 * The flags loader (plan D-21, ST0.02.05). Non-secret answer flags live in
 * config/flags.json; during the transition an env var of the same name
 * overrides the file, and a kill-switch override (ST0.02.06) overrides both.
 * Each resolved flag carries its source so /api/config-status can show where
 * a value came from.
 *
 * The call sites still read their env var directly with the same default as
 * flags.json (a test checks the two agree), so production behaviour is
 * unchanged by this module.
 */
import flagsFile from '@/config/flags.json'

export type FlagKind = 'number' | 'string' | 'switch' | 'list'
export type FlagValue = string | number | null
export type FlagSource = 'flags.json' | 'env' | 'override'

export interface FlagDefinition {
  kind: FlagKind
  default: FlagValue
  readBy: string
  onWhen?: string
  offWhen?: string
  whenUnset?: string
  /** A quality flag (S1.08 onward): the kill-switch B0 preset sets it to offValue. */
  quality?: boolean
  offValue?: string
}

export interface ResolvedFlag {
  name: string
  value: FlagValue
  source: FlagSource
}

/** A whitelisted name may never look like a credential. */
export const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD/i

/**
 * Reviewed names that match SECRET_NAME but are counts, not credentials
 * ("output tokens" is a length limit, "keyword" a search weight). Adding a name here needs review.
 */
export const SECRET_NAME_REVIEWED = new Set(['ASSISTANT_MAX_OUTPUT_TOKENS', 'RAG_ANSWER_MAX_OUTPUT_TOKENS', 'RAG_KEYWORD_BOOST_WEIGHT'])

const KINDS: readonly FlagKind[] = ['number', 'string', 'switch', 'list']

/** Validates a flags file; throws with every problem listed. */
export function parseFlagsFile(raw: unknown): Record<string, FlagDefinition> {
  const problems: string[] = []
  const flags = (raw as { flags?: unknown })?.flags
  if (!flags || typeof flags !== 'object' || Array.isArray(flags)) throw new Error('flags.json: "flags" must be an object')
  const out: Record<string, FlagDefinition> = {}
  for (const [name, def] of Object.entries(flags as Record<string, unknown>)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) problems.push(`${name}: not an env-style name`)
    if (SECRET_NAME.test(name) && !SECRET_NAME_REVIEWED.has(name)) problems.push(`${name}: looks like a secret; secrets never go in flags.json`)
    const d = def as Partial<FlagDefinition>
    if (!d || typeof d !== 'object') { problems.push(`${name}: definition must be an object`); continue }
    if (!KINDS.includes(d.kind as FlagKind)) problems.push(`${name}: unknown kind ${String(d.kind)}`)
    const okDefault = d.default === null || (d.kind === 'number' ? typeof d.default === 'number' && Number.isFinite(d.default) : typeof d.default === 'string')
    if (!okDefault) problems.push(`${name}: default does not match kind ${String(d.kind)}`)
    if (typeof d.readBy !== 'string' || !d.readBy) problems.push(`${name}: readBy (the file that reads it) is required`)
    if (d.quality !== undefined && typeof d.quality !== 'boolean') problems.push(`${name}: quality must be true or false`)
    if (d.quality && (typeof d.offValue !== 'string' || d.offValue === '')) problems.push(`${name}: a quality flag needs an offValue (the B0 preset value)`)
    out[name] = d as FlagDefinition
  }
  if (problems.length) throw new Error(`flags.json is invalid:\n${problems.join('\n')}`)
  return out
}

export const FLAG_DEFINITIONS: Readonly<Record<string, FlagDefinition>> = Object.freeze(parseFlagsFile(flagsFile))

function fromEnv(def: FlagDefinition, raw: string): FlagValue {
  const v = raw.trim()
  if (def.kind !== 'number') return v
  const n = Number(v)
  return v !== '' && Number.isFinite(n) ? n : v // a malformed number stays visible as text
}

/**
 * Every whitelisted flag with its value and source. Precedence: override,
 * then env (set, even to empty: the call sites treat "" differently, so it is shown as set), then flags.json.
 */
export function resolveFlags(
  env: Record<string, string | undefined> = process.env,
  overrides: Readonly<Record<string, string>> = {},
  definitions: Readonly<Record<string, FlagDefinition>> = FLAG_DEFINITIONS,
): ResolvedFlag[] {
  return Object.keys(definitions).sort().map((name) => {
    const def = definitions[name]
    if (Object.prototype.hasOwnProperty.call(overrides, name)) return { name, value: fromEnv(def, overrides[name]), source: 'override' as const }
    const raw = env[name]
    if (raw !== undefined) return { name, value: fromEnv(def, raw), source: 'env' as const }
    return { name, value: def.default, source: 'flags.json' as const }
  })
}

/** Whether a raw override value fits the flag's kind (numbers must parse; lists and switches are text). */
export function validOverrideValue(def: FlagDefinition, raw: string): boolean {
  if (raw.length > 500) return false
  if (def.kind !== 'number') return true
  const v = raw.trim()
  return v !== '' && Number.isFinite(Number(v))
}

/** One flag's resolved value (null when unset and without a default). */
export function flagValue(name: string, env: Record<string, string | undefined> = process.env): FlagValue {
  const def = FLAG_DEFINITIONS[name]
  if (!def) throw new Error(`unknown flag ${name}: add it to config/flags.json`)
  return resolveFlags(env, {}, { [name]: def })[0].value
}
