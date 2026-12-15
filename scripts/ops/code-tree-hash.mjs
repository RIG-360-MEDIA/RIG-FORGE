// code_tree_hash (plan 06 section 1, ST0.02.05 HOW d/e, RT4-01): the git tree hash of the
// ANSWER CLOSURE at a commit. Input = the closure file list of scripts/ops/answer-closure.mjs
// (ST0.02.07); output = SHA-256 over the `git ls-tree -r <sha>` lines of exactly those files,
// in path order ("<mode> <type> <object id>\t<path>\n"). No hand-kept non-answer list.
//
// config/flags.json is left out of the tree hash: its values are inside config_hash (06
// section 1), so a flags-only commit keeps the same code_tree_hash.
//
//   node scripts/ops/code-tree-hash.mjs [<sha>] [--json] [--list]
//
// next.config.mjs calls bakedBuildInfo() during `next build`, so the hash of the commit
// being built is baked into the server bundle (FORGE_CODE_TREE_HASH) and shown by
// GET /api/config-status. Computed from git objects, never from the working tree.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { computeClosure } from './answer-closure.mjs'

/** In the closure but not in the tree hash (their values are hashed elsewhere). */
export const TREE_EXCLUDE = ['config/flags.json']
const CODE_EXT = ['.ts', '.tsx', '.mjs', '.js', '.cjs', '.mts', '.jsx']
const MAX = 256 << 20

function git(args, { cwd, input } = {}) {
  return execFileSync('git', args, { cwd, input, maxBuffer: MAX, stdio: ['pipe', 'pipe', 'pipe'] })
}

/** The full commit id of a ref (throws if it does not name a commit). */
export function resolveCommit(ref, { cwd } = {}) {
  return git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd }).toString('utf8').trim()
}

/** `git ls-tree -r` entries of a commit: { mode, type, oid, path }. */
export function lsTree(ref, { cwd } = {}) {
  const out = git(['ls-tree', '-r', '-z', '--full-tree', ref], { cwd }).toString('utf8')
  return out.split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t')
    const [mode, type, oid] = line.slice(0, tab).split(' ')
    return { mode, type, oid, path: line.slice(tab + 1) }
  })
}

/** Reads many blobs in one `git cat-file --batch` call. Returns oid -> text. */
function readBlobs(oids, { cwd } = {}) {
  const unique = [...new Set(oids)]
  const map = new Map()
  if (!unique.length) return map
  const buf = git(['cat-file', '--batch'], { cwd, input: unique.join('\n') + '\n' })
  let pos = 0
  for (const oid of unique) {
    const nl = buf.indexOf(0x0a, pos)
    const header = buf.subarray(pos, nl).toString('utf8').split(' ')
    if (header[1] === 'missing') throw new Error(`git object ${oid} is missing`)
    const size = Number(header[2])
    map.set(header[0], buf.subarray(nl + 1, nl + 1 + size).toString('utf8'))
    pos = nl + 1 + size + 1
  }
  return map
}

/** The answer-closure file list at a commit (sorted), minus TREE_EXCLUDE, with its tree entries. */
export function closureEntries(ref, { cwd } = {}) {
  const entries = lsTree(ref, { cwd }).filter((e) => e.type === 'blob')
  const byPath = new Map(entries.map((e) => [e.path, e]))
  const code = entries.filter((e) => CODE_EXT.some((x) => e.path.endsWith(x)))
  const blobs = readBlobs(code.map((e) => e.oid), { cwd })
  const read = (f) => blobs.get(byPath.get(f)?.oid) ?? ''
  const closure = computeClosure(entries.map((e) => e.path), read).filter((f) => !TREE_EXCLUDE.includes(f))
  return closure.map((f) => byPath.get(f)).filter(Boolean).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** { commit, hash, files } for a commit. */
export function codeTreeHash(ref = 'HEAD', { cwd } = {}) {
  const commit = resolveCommit(ref, { cwd })
  const entries = closureEntries(commit, { cwd })
  const h = createHash('sha256')
  for (const e of entries) h.update(`${e.mode} ${e.type} ${e.oid}\t${e.path}\n`, 'utf8')
  return { commit, hash: h.digest('hex'), files: entries.length, paths: entries.map((e) => e.path) }
}

/**
 * For next.config.mjs: the env values to bake into the build. Never throws: a build
 * without git (or without .git) bakes nothing and config-status reports "unknown".
 */
export function bakedBuildInfo({ cwd } = {}) {
  try {
    const r = codeTreeHash('HEAD', { cwd })
    return { FORGE_CODE_TREE_HASH: r.hash, FORGE_CODE_TREE_FILES: String(r.files), FORGE_CODE_TREE_COMMIT: r.commit }
  } catch (err) {
    console.warn(`[code-tree-hash] not baked: ${err instanceof Error ? err.message.split('\n')[0] : 'error'}`)
    return { FORGE_CODE_TREE_HASH: '', FORGE_CODE_TREE_FILES: '', FORGE_CODE_TREE_COMMIT: '' }
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/code-tree-hash.mjs')) {
  const args = process.argv.slice(2)
  const ref = args.find((a) => !a.startsWith('--')) ?? 'HEAD'
  try {
    const r = codeTreeHash(ref)
    if (args.includes('--json')) console.log(JSON.stringify(args.includes('--list') ? r : { commit: r.commit, hash: r.hash, files: r.files }, null, 2))
    else {
      console.log(`code_tree_hash ${r.hash} (${r.files} files, commit ${r.commit})`)
      if (args.includes('--list')) console.log(r.paths.join('\n'))
    }
  } catch (err) {
    console.error(`code-tree-hash: ${err instanceof Error ? err.message.split('\n')[0] : 'error'}`)
    process.exit(2)
  }
}
