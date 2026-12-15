// Answer closure (plan ST0.02.07, 06 section 1, RT4-01): the files whose change can change
// an answer. L6 "measured in production" compares only these between the judged candidate
// and production; every other file is non-answer automatically (dashboard, payments, ...).
//
//   node scripts/ops/answer-closure.mjs [--root .] [--json]
//   node scripts/ops/answer-closure.mjs --diff <fromSha> <toSha>   (exit 1 if the diff touches the closure)
//
// Closure = static import closure (relative, '@/' alias, dynamic import(), export-from,
// require) of the answer entry points, plus the always-answer globs; minus the
// always-non-answer globs. npm packages are covered by package.json + the lockfile.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const ENTRY_GLOBS = [
  'app/api/assistant/message/**', 'app/api/nas/bylaws/**', 'app/api/nas/search/**',
  'app/api/nas/content-search/**', 'components/workspace/Bylaws*',
]
export const ALWAYS_ANSWER = [
  'services/**', 'scripts/ops/build-*', 'scripts/nas-connector/**', 'pnpm-lock.yaml',
  'package.json', 'prisma/schema.prisma', 'middleware.ts', 'config/flags.json',
]
export const NEVER_ANSWER = [
  'config/judged-hashes.json', 'eval/**', 'lib/eval/**', 'scripts/eval/**', 'scripts/eval-*',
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

export function importsOf(src) {
  const out = []
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm
  let m
  while ((m = re.exec(src))) out.push(m[1] ?? m[2] ?? m[3] ?? m[4])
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
    for (const spec of importsOf(read(f))) {
      const r = resolve(spec, f, files)
      if (r && !seen.has(r)) stack.push(r)
    }
  }
  for (const f of fileList) if (matchAny(f, ALWAYS_ANSWER)) seen.add(f)
  return [...seen].filter((f) => !matchAny(f, NEVER_ANSWER) || matchAny(f, ['config/flags.json'])).sort()
}

function gitFiles(ref) {
  return execFileSync('git', ['ls-tree', '-r', '--name-only', ref], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean)
}
const gitRead = (ref) => (f) => execFileSync('git', ['show', `${ref}:${f}`], { encoding: 'utf8', maxBuffer: 64 << 20 })

export function closureAt(ref) {
  return computeClosure(gitFiles(ref), gitRead(ref))
}

/** Files changed between two commits that are in the answer closure of EITHER side. */
export function closureDiff(from, to) {
  const changed = execFileSync('git', ['diff', '--name-only', from, to], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const closure = new Set([...closureAt(from), ...closureAt(to)])
  return changed.filter((f) => closure.has(f) || matchAny(f, ALWAYS_ANSWER))
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('answer-closure.mjs')) {
  const a = process.argv.slice(2)
  if (a[0] === '--diff') {
    const hit = closureDiff(a[1], a[2])
    if (hit.length) { console.error(`answer-closure: ${hit.length} answer-affecting file(s) changed:\n` + hit.join('\n')); process.exit(1) }
    console.log('answer-closure: diff touches no answer-affecting file'); process.exit(0)
  }
  const list = closureAt('HEAD')
  if (a.includes('--json')) console.log(JSON.stringify(list, null, 2))
  else console.log(list.join('\n'))
}
