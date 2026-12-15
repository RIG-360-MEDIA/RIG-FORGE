/**
 * What-if config_hash (S1.08 missing-items 5): the config_hash a configuration
 * WILL have in production, computed from a saved GET /api/config-status
 * capture before that configuration is live, so its judged pair can be added
 * to config/judged-hashes.json ahead of the switch window.
 *
 * The capture supplies what only production knows (env-set flag values, which
 * providers have keys, alias targets, service /version values); the change
 * says what moves: a new config/flags.json (the bundle PR), kill-switch style
 * set/clear of single flags, and alias targets. The same functions as
 * /api/config-status (resolve, providerChain, configHash) compute the result,
 * and the capture's own hash must be reproduced first, else nothing is trusted.
 * Pure: no network, no secrets (the capture holds names and hashes only).
 */
import { FLAG_DEFINITIONS, resolveFlags, type FlagDefinition, type FlagSource, type FlagValue, type ResolvedFlag } from './flags'
import type { Observed } from './remote'
import type { HashPair, ServicesObserved } from './services'
import { configHash, providerChain, type ChainEntry } from './status'

type Defs = Readonly<Record<string, FlagDefinition>>

export interface WhatIfChange {
  /** Overrides to set (kill-switch style): NAME -> raw value. */
  set?: Record<string, string>
  /** Overrides to clear: the flag goes back to its flags.json value (assumes no env var underneath). */
  clear?: string[]
  /** Alias targets after the move: alias -> collection. */
  aliases?: Record<string, string>
  /** The config/flags.json that will be deployed (e.g. the bundle PR's); default: this checkout's. */
  definitions?: Defs
}

export interface WhatIfResult {
  codeTreeHash: string
  baseline: HashPair
  whatIf: HashPair
  /** One line per changed input, for the operator to read before using the hash. */
  changes: string[]
}

interface CapturedFlag { name: string; value: FlagValue; source: FlagSource }
interface Capture {
  codeTreeHash: { value: string }
  configHash: HashPair
  flags: CapturedFlag[]
  providerChain: ChainEntry[]
  aliases: Observed<Record<string, string>>
  services: ServicesObserved
}

/** The env name lib/config/status.ts checks to call a provider configured (value irrelevant). */
const CONFIGURED_BY: Record<string, string> = {
  local: 'LOCAL_LLM_BASE_URL', openai: 'OPENAI_API_KEY', groq: 'GROQ_API_KEYS', gemini: 'GEMINI_API_KEYS', cerebras: 'CEREBRAS_API_KEYS',
}

function readCapture(raw: unknown): Capture {
  const d = ((raw as { data?: unknown })?.data ?? raw) as Partial<Capture> | null
  if (!d || !Array.isArray(d.flags) || !Array.isArray(d.providerChain) || !d.aliases || !d.services || !d.configHash || !d.codeTreeHash) {
    throw new Error('not a /api/config-status capture (needs flags, providerChain, aliases, services, configHash, codeTreeHash)')
  }
  return d as Capture
}

/** A raw (override/env style) value as resolveFlags would type it for this flag. */
function typed(name: string, raw: string, defs: Defs): FlagValue {
  const def = defs[name]
  if (!def) throw new Error(`unknown flag ${name}: not in config/flags.json`)
  return resolveFlags({}, { [name]: raw }, { [name]: def })[0].value
}

function aliasesAfter(aliases: Observed<Record<string, string>>, moves: Record<string, string>): Observed<Record<string, string>> {
  const known = aliases.status === 'ok' ? aliases.value : aliases.lastSeen?.value ?? null
  if (!known) throw new Error('the capture has no alias targets (Qdrant aliases unknown and never seen): capture again with Qdrant reachable')
  if (Object.keys(moves).length === 0) return aliases
  const next = { ...known, ...moves }
  const sorted = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]))
  return aliases.status === 'ok'
    ? { ...aliases, value: sorted }
    : { ...aliases, lastSeen: { ...aliases.lastSeen!, value: sorted } }
}

function hashFor(flags: Map<string, FlagValue>, capture: Capture, aliases: Observed<Record<string, string>>): HashPair {
  const env: Record<string, string> = {}
  const configured = new Map(capture.providerChain.map((c) => [c.provider, c.configured]))
  const order = String(flags.get('ASSISTANT_PROVIDER_ORDER') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((p) => p in CONFIGURED_BY)
  for (const p of order) {
    if (!configured.has(p as ChainEntry['provider'])) throw new Error(`provider ${p} is not in the captured chain, so whether it has keys is unknown`)
    if (configured.get(p as ChainEntry['provider'])) env[CONFIGURED_BY[p]!] = 'configured'
  }
  const resolved: ResolvedFlag[] = [...flags.keys()].sort().map((name) => ({ name, value: flags.get(name) ?? null, source: 'flags.json' as const }))
  return configHash(resolved, providerChain(flags, env), aliases, capture.services)
}

export function whatIfConfigHash(rawCapture: unknown, change: WhatIfChange = {}): WhatIfResult {
  const capture = readCapture(rawCapture)
  const aliases = aliasesAfter(capture.aliases, {})
  const base = new Map(capture.flags.map((f) => [f.name, f.value]))
  const baseline = hashFor(base, capture, aliases)
  if (baseline.live !== capture.configHash.live || baseline.lastKnown !== capture.configHash.lastKnown) {
    throw new Error(`the capture's own config_hash does not reproduce (${String(capture.configHash.lastKnown).slice(0, 12)} captured, ${String(baseline.lastKnown).slice(0, 12)} computed): capture and tool differ (other code or an edited file)`)
  }

  const defs = change.definitions ?? FLAG_DEFINITIONS
  const source = new Map(capture.flags.map((f) => [f.name, f.source]))
  const next = new Map<string, FlagValue>()
  const changes: string[] = []
  const note = (name: string, from: FlagValue | undefined, to: FlagValue | undefined, why: string) => {
    if (from !== to) changes.push(`${name}: ${JSON.stringify(from ?? null)} -> ${to === undefined ? '(removed)' : JSON.stringify(to)} (${why})`)
  }

  // 1. A new flags file moves the values that came from flags.json; env and overrides keep theirs.
  for (const name of new Set([...base.keys(), ...(change.definitions ? Object.keys(defs) : [])])) {
    const src = source.get(name)
    if (src === 'env' || src === 'override') { next.set(name, base.get(name) ?? null); continue }
    if (!change.definitions) { next.set(name, base.get(name) ?? null); continue }
    if (!defs[name]) { note(name, base.get(name), undefined, 'not in the new flags file'); continue }
    next.set(name, defs[name].default)
    note(name, base.get(name), defs[name].default, src ? 'new flags.json default' : 'new flag')
  }
  // 2. Clear overrides (back to the flags.json value).
  for (const name of change.clear ?? []) {
    if (!defs[name]) throw new Error(`unknown flag ${name}: not in config/flags.json`)
    if (source.get(name) === 'env') throw new Error(`${name} is set in the environment (Render), not by an override: clear it there`)
    if (source.get(name) !== 'override') continue
    note(name, next.get(name), defs[name].default, 'override cleared; assumes no env var underneath')
    next.set(name, defs[name].default)
  }
  // 3. Set overrides.
  for (const [name, raw] of Object.entries(change.set ?? {})) {
    const v = typed(name, raw, defs)
    note(name, next.get(name), v, 'override')
    next.set(name, v)
  }
  const after = aliasesAfter(capture.aliases, change.aliases ?? {})
  for (const [alias, target] of Object.entries(change.aliases ?? {})) {
    const known = capture.aliases.status === 'ok' ? capture.aliases.value : capture.aliases.lastSeen?.value
    changes.push(`alias ${alias}: ${known?.[alias] ?? '(none)'} -> ${target}`)
  }
  return { codeTreeHash: capture.codeTreeHash.value, baseline, whatIf: hashFor(next, capture, after), changes }
}
