/**
 * Which provider the bylaws cross-check prefers (bundle B2, PR B2b; evidence
 * B2 b2-plan.md F-3, waiver W2-40).
 *
 * The bylaws answer is a draft plus a cross-check (lib/rag/answer.ts
 * streamFromPassages). Today the check pushes the draft's provider to the back
 * of the order, so a different model writes the text the user sees. With the
 * 27B first in the answer chain that would be gpt-4.1, while the B2 eval
 * measures the 27B writing both.
 *
 * RAG_CROSSCHECK_SAME_PROVIDER (switch, default off; the one flag grammar of
 * lib/config/flags.ts parseSwitch: on = 1/true, off = unset/""/0/false, any
 * other value off, fail closed; a quality flag in config/flags.json, so the
 * kill-switch reaches it):
 *   off  the draft's provider goes to the back (today, unchanged)
 *   on   the draft's provider stays first; every other member goes behind it,
 *        so the check moves on only when that provider fails or is unavailable
 */
import { parseSwitch } from '@/lib/config/flags'
import { runtimeSwitch } from '@/lib/config/overrides'
import { PROVIDER_NAMES, type ProviderName } from '@/lib/llm/router-config'

export const CROSSCHECK_SAME_PROVIDER_FLAG = 'RAG_CROSSCHECK_SAME_PROVIDER'

type Env = Record<string, string | undefined>

/**
 * Whether the cross-check stays on the draft's provider. With no raw value
 * (the answer path) the flag is read through runtimeSwitch('RAG_CROSSCHECK_SAME_PROVIDER'):
 * kill-switch override > env > config/flags.json, so the kill-switch reaches
 * it. A value outside the grammar is OFF (fail closed: today's cross-check),
 * logged, and never breaks a bylaws answer.
 */
export function crossCheckSameProviderOn(raw?: string, env: Env = process.env): boolean {
  if (raw === undefined) return runtimeSwitch('RAG_CROSSCHECK_SAME_PROVIDER', env)
  try {
    return parseSwitch(raw, CROSSCHECK_SAME_PROVIDER_FLAG)
  } catch (e) {
    console.error(`[flags] ${(e as Error).message}; treated as off`)
    return false
  }
}

/** The deprioritize option for the cross-check call, given the provider that wrote the draft. */
export function crossCheckPreference(
  draftProvider: ProviderName | null | undefined,
  raw?: string,
): { deprioritize?: ProviderName[] } {
  if (!draftProvider) return {}
  if (!crossCheckSameProviderOn(raw)) return { deprioritize: [draftProvider] }
  return { deprioritize: PROVIDER_NAMES.filter((p) => p !== draftProvider) }
}
