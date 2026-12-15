/**
 * The kill-switch decision (plan ST0.02.06, N5, RT3-05, RT4-06, RT4-12).
 *
 * A request changes the WHOLE override set; the resulting set is allowed only
 * if the pair (current code_tree_hash, resulting config_hash) is listed in
 * config/judged-hashes.json. Checking the resulting set, not flag by flag,
 * refuses combinations nobody measured. Pairs are matched on code too, so a
 * configuration judged on other code is refused.
 *
 * The B0 preset (every quality flag at its offValue, no other override) is
 * always allowed. Before any quality flag exists it is the empty set, i.e.
 * the B0 configuration itself.
 *
 * No build lock, CI state or deploy is an input: a rollback must work exactly
 * when those are broken (RT2-08).
 */
import { validOverrideValue, type FlagDefinition } from './flags'
import type { JudgedPair } from './status'

export const PRESETS = ['B0'] as const
export type Preset = (typeof PRESETS)[number]

export interface OverrideRequest {
  set: Record<string, string | null> | null
  preset: Preset | null
  reason: string
}

type Defs = Readonly<Record<string, FlagDefinition>>

/** Every quality flag at its off value. */
export function b0Preset(definitions: Defs): Record<string, string> {
  return Object.fromEntries(Object.keys(definitions).sort()
    .filter((n) => definitions[n].quality)
    .map((n) => [n, definitions[n].offValue as string]))
}

export function parseOverrideRequest(body: Record<string, unknown>, definitions: Defs): { ok: true; value: OverrideRequest } | { ok: false; error: string } {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (reason.length < 5 || reason.length > 500) return { ok: false, error: 'reason is required (5 to 500 characters)' }
  const hasSet = body.set !== undefined, hasPreset = body.preset !== undefined
  if (hasSet === hasPreset) return { ok: false, error: 'give either "set" or "preset", not both' }
  if (hasPreset) {
    if (!(PRESETS as readonly unknown[]).includes(body.preset)) return { ok: false, error: `unknown preset; known: ${PRESETS.join(', ')}` }
    return { ok: true, value: { set: null, preset: body.preset as Preset, reason } }
  }
  const raw = body.set
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length === 0) return { ok: false, error: '"set" must be a non-empty object of flag name to value (null clears)' }
  const set: Record<string, string | null> = {}
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    const def = definitions[name]
    if (!def) return { ok: false, error: `unknown flag ${name}` }
    if (v === null) { set[name] = null; continue }
    if (typeof v !== 'string' && typeof v !== 'number') return { ok: false, error: `${name}: value must be text, a number or null` }
    const s = String(v)
    if (!validOverrideValue(def, s)) return { ok: false, error: `${name}: value does not fit kind ${def.kind}` }
    set[name] = s
  }
  return { ok: true, value: { set, preset: null, reason } }
}

/** The override set after the request (a new object; inputs untouched). */
export function resultingOverrides(current: Readonly<Record<string, string>>, req: OverrideRequest, definitions: Defs): Record<string, string> {
  if (req.preset === 'B0') return b0Preset(definitions)
  const next: Record<string, string> = { ...current }
  for (const [name, v] of Object.entries(req.set ?? {})) {
    if (v === null) delete next[name]
    else next[name] = v
  }
  return Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]))
}

export interface Decision {
  allowed: boolean
  refusal: string | null
  configHash: string | null
}

const HEX64 = /^[0-9a-f]{64}$/

export function decide(req: OverrideRequest, codeTreeHash: string | null, resultingConfigHash: string | null, judgedPairs: readonly JudgedPair[]): Decision {
  if (req.preset === 'B0') return { allowed: true, refusal: null, configHash: resultingConfigHash }
  if (!codeTreeHash || !HEX64.test(codeTreeHash)) return { allowed: false, refusal: 'code_tree_hash of this build is unknown; only the B0 preset is allowed', configHash: resultingConfigHash }
  if (!resultingConfigHash || !HEX64.test(resultingConfigHash)) {
    return { allowed: false, refusal: 'the resulting config_hash cannot be computed (a service was never seen by this process); only the B0 preset is allowed', configHash: null }
  }
  const listed = judgedPairs.some((p) => p.code_tree_hash === codeTreeHash && p.config_hash === resultingConfigHash)
  return listed
    ? { allowed: true, refusal: null, configHash: resultingConfigHash }
    : { allowed: false, refusal: 'the resulting configuration is not a judged (code_tree_hash, config_hash) pair in config/judged-hashes.json', configHash: resultingConfigHash }
}
