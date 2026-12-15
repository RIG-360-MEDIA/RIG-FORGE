// Plan ST0.02.05 TEST (tests/ops/l6-diff-check.test.mjs in the plan; here so CI's
// test:unit glob runs it) and 06 section 1: which commit diffs keep an L6 claim valid.
// Each case is a real commit in a throwaway git repository.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { codeTreeHash } from '../../scripts/ops/code-tree-hash.mjs'
import { l6DiffCheck } from '../../scripts/ops/l6-diff-check.mjs'

const FIXTURE: Record<string, string> = {
  'app/api/assistant/message/route.ts': "import { reply } from '@/lib/assistant/prompts'\nexport const r = reply",
  'lib/assistant/prompts.ts': "export const reply = 'You are Forgie.'",
  'app/api/nas/search/route.ts': "import { search } from '../../../../lib/nas/client'\nexport const s = search",
  'lib/nas/client.ts': 'export const search = 1',
  'services/rag-core/rag_core/rerank.py': 'MODEL = "x"\n',
  'scripts/ops/build-hybrid-collection.py': 'print(1)\n',
  'package.json': '{ "name": "fixture" }\n',
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'middleware.ts': 'export const m = 1',
  'app/dashboard/page.tsx': 'export default function P() { return null }',
  'docs/runbook.md': '# runbook\n',
  'config/flags.json': '{ "version": 1, "flags": {} }\n',
  'config/judged-hashes.json': '{ "version": 1, "pairs": [] }\n',
}

let repo = ''
let base = ''

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
}
function write(path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}
/** A commit on top of base with the given edits; returns its sha. */
function commitOnBase(name: string, edits: Record<string, string>): string {
  git('checkout', '-q', '-B', name, base)
  for (const [p, text] of Object.entries(edits)) write(p, text)
  git('add', '-A')
  git('commit', '-q', '-m', name)
  return git('rev-parse', 'HEAD')
}

before(() => {
  repo = mkdtempSync(join(tmpdir(), 'l6-diff-'))
  git('init', '-q')
  for (const [p, text] of Object.entries(FIXTURE)) write(p, text)
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  base = git('rev-parse', 'HEAD')
})
after(() => rmSync(repo, { recursive: true, force: true }))

const check = (sha: string) => l6DiffCheck(base, sha, { cwd: repo })

test('a commit touching lib/assistant/prompts.ts FAILS', () => {
  const r = check(commitOnBase('prompts', { 'lib/assistant/prompts.ts': "export const reply = 'You are Forgie, briefly.'" }))
  assert.equal(r.pass, false)
  assert.deepEqual(r.answerPaths, ['lib/assistant/prompts.ts'])
  assert.notEqual(r.candidate.hash, r.prod.hash)
})

for (const [label, path] of [
  ['lib/nas/', 'lib/nas/client.ts'],
  ['services/rag-core/', 'services/rag-core/rag_core/rerank.py'],
  ['the collection builder', 'scripts/ops/build-hybrid-collection.py'],
  ['package.json', 'package.json'],
  ['middleware.ts', 'middleware.ts'],
] as const) {
  test(`a commit touching ${label} FAILS`, () => {
    const r = check(commitOnBase(`touch-${path.replace(/\W/g, '-')}`, { [path]: readFileSync(join(repo, path), 'utf8') + '\n// changed\n' }))
    assert.equal(r.pass, false, path)
    assert.ok(r.answerPaths.includes(path), path)
  })
}

test('a new answer-closure file (new import from the chat route) FAILS', () => {
  const r = check(commitOnBase('new-import', {
    'lib/assistant/prompts.ts': "import { extra } from './extra'\nexport const reply = extra",
    'lib/assistant/extra.ts': "export const extra = 'x'",
  }))
  assert.equal(r.pass, false)
  assert.deepEqual(r.answerPaths, ['lib/assistant/extra.ts', 'lib/assistant/prompts.ts'])
})

test('a docs-only commit PASSES with an equal code_tree_hash', () => {
  const r = check(commitOnBase('docs', { 'docs/runbook.md': '# runbook\n\nmore\n', 'docs/new.md': '# new\n' }))
  assert.equal(r.pass, true)
  assert.equal(r.candidate.hash, r.prod.hash)
})

test('a commit touching only config/flags.json PASSES (its values are in config_hash)', () => {
  const r = check(commitOnBase('flags', { 'config/flags.json': '{ "version": 1, "flags": { "RAG_HYBRID": { "kind": "switch", "default": "1", "readBy": "x" } } }\n' }))
  assert.equal(r.pass, true)
  assert.equal(r.candidate.hash, r.prod.hash)
})

test('a commit that only appends to config/judged-hashes.json PASSES', () => {
  const r = check(commitOnBase('judged', { 'config/judged-hashes.json': '{ "version": 1, "pairs": [{ "code_tree_hash": "a", "config_hash": "b" }] }\n' }))
  assert.equal(r.pass, true)
  assert.deepEqual(r.answerPaths, [])
})

test('a commit to app/dashboard (outside the closure) PASSES although the tree differs', () => {
  const r = check(commitOnBase('dashboard', { 'app/dashboard/page.tsx': 'export default function P() { return 1 }' }))
  assert.equal(r.pass, true)
})

test('code_tree_hash is stable, covers the closure only, and is the same from either commit order', () => {
  const a = codeTreeHash(base, { cwd: repo })
  assert.equal(codeTreeHash(base, { cwd: repo }).hash, a.hash)
  assert.match(a.hash, /^[0-9a-f]{64}$/)
  assert.ok(a.paths.includes('lib/assistant/prompts.ts') && a.paths.includes('lib/nas/client.ts'))
  for (const outside of ['config/flags.json', 'config/judged-hashes.json', 'docs/runbook.md', 'app/dashboard/page.tsx']) assert.ok(!a.paths.includes(outside), outside)
  const sha = commitOnBase('prompts-2', { 'lib/assistant/prompts.ts': 'export const reply = 2' })
  assert.deepEqual(l6DiffCheck(sha, base, { cwd: repo }).answerPaths, check(sha).answerPaths)
})

test('an unknown commit throws (the CLI exits 2, never a pass)', () => {
  assert.throws(() => l6DiffCheck(base, 'deadbeef'.repeat(5), { cwd: repo }))
})
