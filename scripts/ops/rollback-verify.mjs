// Rollback-class verification (plan ST0.02.04 HOW f, 06 LG-3; red-team RT-P0A-02).
//
// A deploy is a rollback only if BOTH hold, each from a source a branch cannot write:
//  1. production served the commit before: a SUCCESSFUL run of
//     .github/workflows/post-deploy.yml on branch main, in this repository, for exactly
//     that commit (post-deploy only succeeds after /api/version reported the commit).
//     GitHub writes the run records; a branch cannot create a main run of that file.
//     The commit must also be an ancestor of origin/main.
//  2. its (code_tree_hash, config_hash) pair is recorded in config/judged-hashes.json as
//     committed on origin/main (never the checked-out or dispatching branch), with
//     code_tree_hash RECOMPUTED for the commit by origin/main's
//     scripts/ops/code-tree-hash.mjs and config_hash = the live config_hash reported by
//     production. Self-declared fields in the file ("commit", "served") are ignored.
// If any fact is unknown (script not on main yet, live hash unavailable, API error) the
// rollback is refused: fail closed. Until ST0.02.05 lands code-tree-hash.mjs and
// /api/config-status, the rollback class therefore refuses every request; use the Render
// dashboard rollback (docs/quality/DEPLOY-RULES.md).
import { execFileSync } from 'node:child_process'

export const POST_DEPLOY_PATH = '.github/workflows/post-deploy.yml'
const HEX40 = /^[0-9a-f]{40}$/
const HEX64 = /^[0-9a-f]{64}$/

export const isFullSha = (s) => typeof s === 'string' && HEX40.test(s)

/** @param {Array<Record<string, any>>} runs GitHub workflow_runs */
export function servedByPostDeploy(runs, sha, repo) {
  return (runs ?? []).some((r) => r?.path === POST_DEPLOY_PATH && r.head_branch === 'main' && r.head_sha === sha &&
    r.conclusion === 'success' && (r.event === 'push' || r.event === 'workflow_dispatch') &&
    r.head_repository?.full_name === repo)
}

/** Pairs from the file text; only well-formed (code_tree_hash, config_hash) pairs count. */
export function parsePairs(text) {
  if (typeof text !== 'string') return []
  let data
  try { data = JSON.parse(text) } catch { return [] }
  const pairs = Array.isArray(data?.pairs) ? data.pairs : []
  return pairs.filter((p) => HEX64.test(p?.code_tree_hash ?? '') && HEX64.test(p?.config_hash ?? ''))
    .map((p) => ({ code_tree_hash: p.code_tree_hash, config_hash: p.config_hash }))
}

/**
 * @param {{ sha: string, repo: string, runs: any[], onMain: boolean, judgedText: string|null,
 *           codeTreeHash: string|null, configHash: string|null }} f
 * @returns {{ claimed: true, previouslyServed: boolean, pairRecorded: boolean, reasons: string[] }}
 */
export function verifyRollback(f) {
  const reasons = []
  if (!isFullSha(f.sha)) reasons.push('not a full 40-hex commit SHA')
  const served = servedByPostDeploy(f.runs, f.sha, f.repo)
  if (!served) reasons.push('no successful post-deploy run on main for this commit (production never confirmed serving it)')
  if (!f.onMain) reasons.push('commit is not on origin/main')
  if (!(typeof f.codeTreeHash === 'string' && HEX64.test(f.codeTreeHash))) reasons.push('code_tree_hash could not be recomputed (scripts/ops/code-tree-hash.mjs not on origin/main yet, ST0.02.05)')
  if (!(typeof f.configHash === 'string' && HEX64.test(f.configHash))) reasons.push('live config_hash unknown (/api/config-status, ST0.02.05)')
  const pairs = parsePairs(f.judgedText)
  const recorded = pairs.some((p) => p.code_tree_hash === f.codeTreeHash && p.config_hash === f.configHash)
  if (!recorded) reasons.push('the (code_tree_hash, config_hash) pair is not in config/judged-hashes.json on origin/main')
  return { claimed: true, previouslyServed: served && !!f.onMain && isFullSha(f.sha), pairRecorded: recorded, reasons }
}

// ---------------------------------------------------------------- I/O (git)
const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 << 20, stdio: ['ignore', 'pipe', 'pipe'] })

/** config/judged-hashes.json as committed on origin/main, or null. */
export function readJudgedFromMain(root = '.', ref = 'origin/main') {
  try { return git(root, ['show', `${ref}:config/judged-hashes.json`]) } catch { return null }
}

export function isOnMain(sha, root = '.', ref = 'origin/main') {
  if (!isFullSha(sha)) return false
  try { git(root, ['merge-base', '--is-ancestor', sha, ref]); return true } catch { return false }
}

/** Recompute code_tree_hash with the script as committed on origin/main; null if absent or failing. */
export function recomputeCodeTreeHash(sha, root = '.', ref = 'origin/main') {
  if (!isFullSha(sha)) return null
  try { git(root, ['cat-file', '-e', `${ref}:scripts/ops/code-tree-hash.mjs`]) } catch { return null }
  try {
    const src = git(root, ['show', `${ref}:scripts/ops/code-tree-hash.mjs`])
    const out = execFileSync(process.execPath, ['--input-type=module', '-', sha], { cwd: root, input: src, encoding: 'utf8', timeout: 120_000 }).trim().split(/\s+/).pop()
    return HEX64.test(out ?? '') ? out : null
  } catch { return null }
}
