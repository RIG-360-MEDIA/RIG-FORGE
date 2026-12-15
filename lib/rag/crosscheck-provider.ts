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
 * other value refused):
 *   off  the draft's provider goes to the back (today, unchanged)
 *   on   the draft's provider stays first; every other member goes behind it,
 *        so the check moves on only when that provider fails or is unavailable
 */
import { parseSwitch } from '@/lib/config/flags'
import { PROVIDER_NAMES, type ProviderName } from '@/lib/llm/router-config'

export const CROSSCHECK_SAME_PROVIDER_FLAG = 'RAG_CROSSCHECK_SAME_PROVIDER'

export function crossCheckSameProviderOn(raw: string | undefined = process.env.RAG_CROSSCHECK_SAME_PROVIDER): boolean {
  return parseSwitch(raw, CROSSCHECK_SAME_PROVIDER_FLAG)
}

/** The deprioritize option for the cross-check call, given the provider that wrote the draft. */
export function crossCheckPreference(
  draftProvider: ProviderName | null | undefined,
  raw: string | undefined = process.env.RAG_CROSSCHECK_SAME_PROVIDER,
): { deprioritize?: ProviderName[] } {
  if (!draftProvider) return {}
  if (!crossCheckSameProviderOn(raw)) return { deprioritize: [draftProvider] }
  return { deprioritize: PROVIDER_NAMES.filter((p) => p !== draftProvider) }
}
