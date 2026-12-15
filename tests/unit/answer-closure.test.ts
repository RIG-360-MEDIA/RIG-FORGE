// Plan ST0.02.07 TEST (closure part; the merge-freeze cases come with D-26).
import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain ESM script without types
import { computeClosure, importsOf, globToRegExp } from '../../scripts/ops/answer-closure.mjs'

const repo: Record<string, string> = {
  'app/api/assistant/message/route.ts': "import { reply } from '@/lib/assistant/prompts'\nconst t = await import('../../../../lib/assistant/tools/bylaws')",
  'lib/assistant/prompts.ts': "export * from './rules'\nexport const reply = 1",
  'lib/assistant/rules/index.ts': 'export const r = 1',
  'lib/assistant/tools/bylaws.ts': "import { search } from '@/lib/rag/qdrant'",
  'lib/rag/qdrant.ts': "import x from 'qdrant-js'\nexport const search = 1",
  'lib/payments.ts': 'export const pay = 1',
  'app/dashboard/page.tsx': "import { pay } from '@/lib/payments'",
  'components/projects/List.tsx': 'export const L = 1',
  '.github/workflows/ci.yml': 'name: CI',
  'config/judged-hashes.json': '{"pairs":[]}',
  'config/flags.json': '{}',
  'lib/eval/scorers.ts': 'export const s = 1',
  'services/rag-core/rag_core/rerank.py': 'x = 1',
  'package.json': '{}',
  'docs/README.md': '# docs',
}
const read = (f: string) => repo[f] ?? ''
const closure = (r = repo) => computeClosure(Object.keys(r), (f: string) => r[f] ?? '')

test('chat route imports are followed (alias, relative, dynamic, export-from)', () => {
  const c = closure()
  for (const f of ['lib/assistant/prompts.ts', 'lib/assistant/rules/index.ts', 'lib/assistant/tools/bylaws.ts', 'lib/rag/qdrant.ts']) assert.ok(c.includes(f), f)
})
test('a change to lib/assistant/prompts.ts is answer-affecting', () => {
  assert.ok(closure().includes('lib/assistant/prompts.ts'))
})
test('judged-hashes.json, eval, workflows, docs are never answer-affecting', () => {
  const c = closure()
  for (const f of ['config/judged-hashes.json', 'lib/eval/scorers.ts', '.github/workflows/ci.yml', 'docs/README.md']) assert.ok(!c.includes(f), f)
})
test('dashboard, projects and payments are outside the closure', () => {
  const c = closure()
  for (const f of ['app/dashboard/page.tsx', 'components/projects/List.tsx', 'lib/payments.ts']) assert.ok(!c.includes(f), f)
})
test('services, package.json and flags.json are always answer-affecting', () => {
  const c = closure()
  for (const f of ['services/rag-core/rag_core/rerank.py', 'package.json', 'config/flags.json']) assert.ok(c.includes(f), f)
})
test('a new import of lib/payments.ts from the chat path brings it into the closure', () => {
  const r = { ...repo, 'lib/assistant/prompts.ts': repo['lib/assistant/prompts.ts'] + "\nimport { pay } from '@/lib/payments'" }
  assert.ok(closure(r).includes('lib/payments.ts'))
})
test('importsOf and globToRegExp basics', () => {
  assert.deepEqual(importsOf("import a from './a'\nexport { b } from \"../b\"\nrequire('c')"), ['./a', '../b', 'c'])
  assert.ok(globToRegExp('app/api/nas/bylaws/**').test('app/api/nas/bylaws/answer/route.ts'))
  assert.ok(!globToRegExp('components/workspace/Bylaws*').test('components/workspace/Other.tsx'))
  void read
})
