import type { ConfigStatus } from './status'

/**
 * Top-level, plain-string hashes beside the standard { data, error } envelope.
 * scripts/ops/deploy-gate.mjs (PR #29) reads `config_hash` from the response
 * root for the rollback check; "unknown" is never a valid hash there, so it
 * refuses (fail closed). Names and hashes only.
 */
export function deployHashFields(status: ConfigStatus): { config_hash: string; code_tree_hash: string } {
  return { config_hash: status.configHash.live, code_tree_hash: status.codeTreeHash.value }
}
