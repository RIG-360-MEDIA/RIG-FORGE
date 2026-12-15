/**
 * Which provider the bylaws cross-check prefers (bundle B2, PR B2b).
 * Red-test stand-in: today's behaviour only; the flag is not read yet.
 */
import type { ProviderName } from '@/lib/llm/router-config'

export function crossCheckSameProviderOn(_raw: string | undefined = process.env.RAG_CROSSCHECK_SAME_PROVIDER): boolean {
  return false
}

export function crossCheckPreference(
  draftProvider: ProviderName | null | undefined,
  _raw: string | undefined = process.env.RAG_CROSSCHECK_SAME_PROVIDER,
): { deprioritize?: ProviderName[] } {
  return draftProvider ? { deprioritize: [draftProvider] } : {}
}
