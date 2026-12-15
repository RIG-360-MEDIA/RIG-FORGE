/**
 * Egress gate by data class (plan ST4.03.03; gap A2, D-08, RT2-23, RT3-16).
 *
 * Every router call says what kind of content its prompt carries. The class
 * decides which providers may receive it:
 *   never            - the content must not be sent anywhere (ID-gated)
 *   local_only       - the office host only (NAS passages or questions, D-08)
 *   paid_no_training - the local host, or a cloud provider whose recorded
 *                      terms are a paid tier that excludes training (bylaws)
 *   any_but_free     - any provider except one marked free tier (assistant
 *                      features: today's behaviour, owner confirms per source)
 * A call without a class is treated as NAS (fail closed). Several classes in
 * one prompt take the strictest policy. Policies for nas and id_gated cannot be
 * loosened by config (router-config.ts).
 */
import type { EgressPolicy, ProviderName, ProviderTerms, RouterConfig } from './router-config'

export const DATA_CLASSES = [
  'bylaws',
  'nas',
  'id_gated',
  'assistant_chat',
  'assistant_gmail',
  'assistant_drive',
  'assistant_whatsapp',
  'assistant_tasks',
  'assistant_standup',
  'assistant_daily_log',
  'assistant_github',
  'assistant_meet',
  'assistant_proposals',
] as const
export type DataClass = (typeof DATA_CLASSES)[number]

export const DEFAULT_CLASS_POLICIES: Readonly<Record<DataClass, EgressPolicy>> = {
  bylaws: 'paid_no_training',
  nas: 'local_only',
  id_gated: 'never',
  assistant_chat: 'any_but_free',
  assistant_gmail: 'any_but_free',
  assistant_drive: 'any_but_free',
  assistant_whatsapp: 'any_but_free',
  assistant_tasks: 'any_but_free',
  assistant_standup: 'any_but_free',
  assistant_daily_log: 'any_but_free',
  assistant_github: 'any_but_free',
  assistant_meet: 'any_but_free',
  assistant_proposals: 'any_but_free',
}

const STRICTNESS: Readonly<Record<EgressPolicy, number>> = {
  never: 0,
  local_only: 1,
  paid_no_training: 2,
  any_but_free: 3,
}

export interface EgressDecision {
  classes: DataClass[]
  policy: EgressPolicy
  /** True when no class (or an unknown one) was given and NAS rules were applied. */
  failClosed: boolean
  allowed: ProviderName[]
  removed: ProviderName[]
}

function isDataClass(v: unknown): v is DataClass {
  return typeof v === 'string' && (DATA_CLASSES as readonly string[]).includes(v)
}

export function policyFor(
  input: DataClass | readonly DataClass[] | undefined,
  overrides: Readonly<Record<string, EgressPolicy>> = {},
): { classes: DataClass[]; policy: EgressPolicy; failClosed: boolean } {
  const given = input === undefined ? [] : Array.isArray(input) ? [...input] : [input as DataClass]
  const known = given.filter(isDataClass)
  const failClosed = known.length === 0 || known.length !== given.length
  const classes: DataClass[] = failClosed ? [...new Set<DataClass>([...known, 'nas'])] : [...new Set(known)]
  let policy: EgressPolicy = 'any_but_free'
  for (const c of classes) {
    const p = overrides[c] ?? DEFAULT_CLASS_POLICIES[c]
    if (STRICTNESS[p] < STRICTNESS[policy]) policy = p
  }
  return { classes, policy, failClosed }
}

export function providerAllowed(provider: ProviderName, policy: EgressPolicy, terms: ProviderTerms): boolean {
  if (policy === 'never') return false
  if (provider === 'local') return true
  if (policy === 'local_only') return false
  if (policy === 'paid_no_training') return terms.tier === 'paid' && terms.noTraining
  return terms.tier !== 'free'
}

/** Which members of `order` may receive this content. */
export function egressDecision(
  order: readonly ProviderName[],
  input: DataClass | readonly DataClass[] | undefined,
  cfg: Pick<RouterConfig, 'terms' | 'classPolicies'>,
): EgressDecision {
  const { classes, policy, failClosed } = policyFor(input, cfg.classPolicies)
  const allowed: ProviderName[] = []
  const removed: ProviderName[] = []
  for (const p of order) (providerAllowed(p, policy, cfg.terms[p]) ? allowed : removed).push(p)
  return { classes, policy, failClosed, allowed, removed }
}

/** The data-class table with the policy in force, for /api/config-status. */
export function classPolicyTable(overrides: Readonly<Record<string, EgressPolicy>> = {}): Record<DataClass, EgressPolicy> {
  const out = { ...DEFAULT_CLASS_POLICIES }
  for (const c of DATA_CLASSES) if (overrides[c]) out[c] = overrides[c] as EgressPolicy
  return out
}
