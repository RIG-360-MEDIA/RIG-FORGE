/**
 * Server-side entry for flag reads on the answer path (S1.08 missing-items 3).
 *
 * Importing this module registers the DB-backed kill-switch override cache
 * (lib/config/override-store.ts) in the importing bundle, so an answer route
 * sees overrides even if the admin override route was never loaded in that
 * process. primeFlagOverrides() is awaited at the start of each answer path
 * (retrieve(), streamPlainAnswer()) before any flag is read, so the first
 * request after a restart already sees the kill-switch.
 */
import { overrideCache } from './override-store'
import { hasProcessOverrideCache, primeOverrides, setProcessOverrideCache } from './overrides'

export async function primeFlagOverrides(): Promise<void> {
  // override-store registers itself on import; this keeps the registration even if a bundler drops that side effect.
  if (!hasProcessOverrideCache()) setProcessOverrideCache(overrideCache)
  await primeOverrides(Date.now())
}
