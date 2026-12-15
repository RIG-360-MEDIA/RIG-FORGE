// l6-diff-check (plan 06 section 1 L6 condition 2, ST0.02.05, RT3-01, RT4-01).
//
//   node scripts/ops/l6-diff-check.mjs <candidate-sha> <prod-sha> [--json]
//
// PASSES (exit 0) when the two commits have the same code_tree_hash, or when no path
// changed between them is in the answer closure of either commit. FAILS (exit 1) and
// lists the answer-affecting paths otherwise. Exit 2 = could not check (bad sha, no git):
// never treat that as a pass.
//
// Not answer-affecting by definition (06 section 1): config/flags.json (its values are in
// config_hash), config/judged-hashes.json, eval, docs, tests, workflows (the NEVER_ANSWER
// list of scripts/ops/answer-closure.mjs).
import { execFileSync } from 'node:child_process'
import { ALWAYS_ANSWER, NEVER_ANSWER, globToRegExp } from './answer-closure.mjs'
import { codeTreeHash, resolveCommit, TREE_EXCLUDE } from './code-tree-hash.mjs'

const matchAny = (f, globs) => globs.some((g) => globToRegExp(g).test(f))

/** Paths changed between two commits (both sides of a rename, no rename pairing). */
export function changedPaths(a, b, { cwd } = {}) {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', a, b], { cwd, maxBuffer: 64 << 20 })
    .toString('utf8').split('\0').filter(Boolean)
}

/**
 * @returns {{ pass: boolean, reason: string, candidate: {commit:string,hash:string}, prod: {commit:string,hash:string}, answerPaths: string[] }}
 */
export function l6DiffCheck(candidateRef, prodRef, { cwd } = {}) {
  const c = codeTreeHash(resolveCommit(candidateRef, { cwd }), { cwd })
  const p = codeTreeHash(resolveCommit(prodRef, { cwd }), { cwd })
  const base = { candidate: { commit: c.commit, hash: c.hash }, prod: { commit: p.commit, hash: p.hash } }
  if (c.hash === p.hash) return { pass: true, reason: 'equal code_tree_hash', ...base, answerPaths: [] }
  const closure = new Set([...c.paths, ...p.paths])
  const answerPaths = changedPaths(c.commit, p.commit, { cwd }).filter((f) =>
    !TREE_EXCLUDE.includes(f) && (closure.has(f) || (matchAny(f, ALWAYS_ANSWER) && !matchAny(f, NEVER_ANSWER))))
  return answerPaths.length
    ? { pass: false, reason: `${answerPaths.length} answer-closure path(s) changed`, ...base, answerPaths }
    : { pass: true, reason: 'no changed path is in the answer closure', ...base, answerPaths }
}


if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/l6-diff-check.mjs')) {
  const args = process.argv.slice(2)
  const [candidate, prod] = args.filter((a) => !a.startsWith('--'))
  if (!candidate || !prod) {
    console.error('usage: node scripts/ops/l6-diff-check.mjs <candidate-sha> <prod-sha> [--json]')
    process.exit(2)
  }
  let r
  try {
    r = l6DiffCheck(candidate, prod)
  } catch (err) {
    console.error(`l6-diff-check: could not check: ${err instanceof Error ? err.message.split('\n')[0] : 'error'}`)
    process.exit(2)
  }
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2))
  else {
    console.log(`candidate ${r.candidate.commit} code_tree_hash ${r.candidate.hash}`)
    console.log(`prod      ${r.prod.commit} code_tree_hash ${r.prod.hash}`)
    console.log(`${r.pass ? 'PASS' : 'FAIL'}: ${r.reason}`)
    for (const f of r.answerPaths) console.log(`  ${f}`)
  }
  process.exit(r.pass ? 0 : 1)
}
