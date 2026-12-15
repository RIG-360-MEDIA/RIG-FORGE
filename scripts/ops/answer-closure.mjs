// Answer closure (plan ST0.02.07, 06 section 1, RT4-01): the files whose change can change
// an answer. L6 "measured in production" compares only these between the judged candidate
// and production; every other file is non-answer automatically (dashboard, payments, ...).
//
//   node scripts/ops/answer-closure.mjs [<sha>] [--root <dir>] [--json | --hash]
//   node scripts/ops/answer-closure.mjs --diff <fromSha> <toSha> [--root <dir>]
//        (exit 1 if the diff touches the closure of either side)
//
// <sha> defaults to HEAD; --root is the git checkout to read (default: the current
// directory). Output: the sorted file list, then "closure-hash <sha256>" (the SHA-256 of
// the list joined by newlines); --json prints {sha, hash, files}; --hash prints the hash only.
//
// Closure = static import closure (relative, '@/' alias, dynamic import(), export-from,
// require) of the answer entry points, plus the always-answer globs; minus the
// always-non-answer globs. npm packages are covered by package.json + the lockfile.
// A dynamic import() whose argument is not a plain string literal cannot be followed,
// so it is an error (fail loudly rather than silently leave a file out, RT-P0A-20).
//
// Entry points (06 section 1 names only the web chat route; RT-P0A-06 found the other
// answer paths, raised as a plan change): the web assistant, WhatsApp, team-chat Forgie
// (lib/chat/service.ts calls Forgie for every chat message route), every NAS route
// (search, answer, source opening, permissions, reindex), the crons that change the
// index, the chat and Bylaws UI (request shape, state dropdown, clarify).
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'

export const ENTRY_GLOBS = [
  'app/api/assistant/message/**', 'app/api/nas/**', 'app/api/whatsapp/**',
  'lib/chat/service.ts', 'lib/chat/forgie.ts',
  'app/api/cron/bylaws-sync/**', 'app/api/cron/rag-*/**',
  'components/assistant/**', 'components/workspace/Bylaws*', 'components/workspace/FilesPanel*',
]
// config/flags.json is NOT here: its values are inside config_hash (06 section 1), so a
// flags-only change must not move code_tree_hash or fail l6-diff-check (RT-P0A-07).
export const ALWAYS_ANSWER = [
  'services/**', 'scripts/ops/build-*', 'scripts/nas-connector/**', 'pnpm-lock.yaml',
  'package.json', 'prisma/schema.prisma', 'middleware.ts',
  'next.config.*', 'render.yaml', 'tsconfig.json', '.node-version',
]
export const NEVER_ANSWER = [
  'config/judged-hashes.json', 'config/flags.json', 'eval/**', 'lib/eval/**', 'scripts/eval/**', 'scripts/eval-*',
  'scripts/ops/*-replay*', 'scripts/ops/*monitor*', '.github/**', 'docs/**', '**/*.md',
  'tests/**', '**/test_*.py', '**/*.test.ts', '**/tests/**',
]
const EXT = ['.ts', '.tsx', '.mjs', '.js', '.cjs', '.mts', '.jsx']

export function globToRegExp(g) {
  let re = ''
  for (let i = 0; i < g.length; i++) {
    const c = g[i]
    if (c === '*' && g[i + 1] === '*') { re += g[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += g[i + 2] === '/' ? 2 : 1 }
    else if (c === '*') re += '[^/]*'
    else if ('.+?^${}()|[]\\'.includes(c)) re += '\\' + c
    else re += c
  }
  return new RegExp('^' + re + '$')
}
const matchAny = (f, globs) => globs.some((g) => globToRegExp(g).test(f))

// import( followed by anything but a quote: a template literal or an expression.
const NON_LITERAL_IMPORT = /(?<![\w.$])import\s*\(\s*(?!['"])(?!\s*\))/

export function importsOf(src, file = '<source>') {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const bad = code.match(NON_LITERAL_IMPORT)
  if (bad) throw new Error(`answer-closure: dynamic import with a non-literal argument in ${file}; it cannot be followed (use a string literal)`)
  const out = []
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm
  let m
  while ((m = re.exec(code))) out.push(m[1] ?? m[2] ?? m[3] ?? m[4])
  return out
}

function resolve(spec, fromFile, files) {
  let base
  if (spec.startsWith('@/')) base = spec.slice(2)
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec))
  else return null // package: covered by package.json + lockfile
  for (const cand of [base, ...EXT.map((e) => base + e), ...EXT.map((e) => base + '/index' + e)]) {
    if (files.has(cand)) return cand
  }
  return null
}

/** @param {Map<string,string>|null} contents path -> source; @param {string[]} fileList */
export function computeClosure(fileList, read) {
  const files = new Set(fileList)
  const entries = fileList.filter((f) => matchAny(f, ENTRY_GLOBS))
  const seen = new Set()
  const stack = [...entries]
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f)) continue
    seen.add(f)
    if (!EXT.some((e) => f.endsWith(e))) continue
    for (const spec of importsOf(read(f), f)) {
      const r = resolve(spec, f, files)
      if (r && !seen.has(r)) stack.push(r)
    }
  }
  for (const f of fileList) if (matchAny(f, ALWAYS_ANSWER)) seen.add(f)
  return [...seen].filter((f) => !matchAny(f, NEVER_ANSWER)).sort()
}

/** SHA-256 of the sorted closure list joined by newlines (order-free, stable). */
export function closureHash(list) {
  return crypto.createHash('sha256').update([...list].sort().join('\n')).digest('hex')
}

/**
 * Changed files that are answer-affecting: in the given closure, or matching an
 * always-answer glob, and never in the always-non-answer list (the same filter as the
 * closure itself, so a test or README under services/** is not a hit, RT-P0A-20).
 */
export function answerHits(changed, closure) {
  const inClosure = new Set(closure)
  return changed.filter((f) => !matchAny(f, NEVER_ANSWER) && (inClosure.has(f) || matchAny(f, ALWAYS_ANSWER)))
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })
const gitFiles = (ref, root) => git(root, ['ls-tree', '-r', '--name-only', ref]).split('\n').filter(Boolean)
const gitRead = (ref, root) => (f) => git(root, ['show', `${ref}:${f}`])

export function closureAt(ref, root = '.') {
  return computeClosure(gitFiles(ref, root), gitRead(ref, root))
}

/** Files changed between two commits that are in the answer closure of EITHER side. */
export function closureDiff(from, to, root = '.') {
  const changed = git(root, ['diff', '--name-only', from, to]).split('\n').filter(Boolean)
  return answerHits(changed, [...closureAt(from, root), ...closureAt(to, root)])
}

function main(argv) {
  const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
  const root = opt('--root') ?? '.'
  const positional = argv.filter((x, i) => !x.startsWith('--') && argv[i - 1] !== '--root')
  if (argv[0] === '--diff') {
    const [from, to] = positional
    if (!from || !to) { console.error('usage: answer-closure.mjs --diff <fromSha> <toSha> [--root <dir>]'); return 2 }
    const hit = closureDiff(from, to, root)
    if (hit.length) { console.error(`answer-closure: ${hit.length} answer-affecting file(s) changed:\n` + hit.join('\n')); return 1 }
    console.log('answer-closure: diff touches no answer-affecting file'); return 0
  }
  const sha = git(root, ['rev-parse', '--verify', `${positional[0] ?? 'HEAD'}^{commit}`]).trim()
  const list = closureAt(sha, root)
  const hash = closureHash(list)
  if (argv.includes('--hash')) console.log(hash)
  else if (argv.includes('--json')) console.log(JSON.stringify({ sha, hash, files: list }, null, 2))
  else console.log(`${list.join('\n')}\nclosure-hash ${hash}`)
  return 0
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/answer-closure.mjs')) {
  try { process.exitCode = main(process.argv.slice(2)) } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 2 }
}
