// Plan ST0.02.07 TEST (closure part only; the l6-diff-check, switch-window and rollback
// cases come with ST0.02.05 and D-26). Red-team RT-P0A-06, -07 and -20 cases included.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
// @ts-expect-error plain ESM script without types
import { computeClosure, importsOf, globToRegExp, answerHits, closureAt, closureHash } from '../../scripts/ops/answer-closure.mjs'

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
  'services/rag-core/tests/test_rerank.py': 'x = 1',
  'services/rag-core/README.md': '# rag-core',
  'package.json': '{}',
  'docs/README.md': '# docs',
  // Answer paths the first closure missed (RT-P0A-06).
  'app/api/whatsapp/incoming/route.ts': "import { handle } from '@/lib/assistant/whatsapp-handler'",
  'lib/assistant/whatsapp-handler.ts': "import { generate } from '@/lib/llm/generate'",
  'lib/llm/generate.ts': "import { pick } from './provider'",
  'lib/llm/provider.ts': "import { breaker } from './circuit-breaker'",
  'lib/llm/circuit-breaker.ts': 'export const breaker = 1',
  'app/api/chat/conversations/[id]/messages/route.ts': "import { send } from '@/lib/chat/service'",
  'lib/chat/service.ts': "import { replyAsForgieInChat } from './forgie'",
  'lib/chat/forgie.ts': "import { generate } from '@/lib/llm/generate'",
  'app/api/nas/source/route.ts': "import { open } from '@/lib/nas/open'",
  'lib/nas/open.ts': 'export const open = 1',
  'app/api/nas/reindex/route.ts': 'export const POST = 1',
  'app/api/nas/share/route.ts': 'export const POST = 1',
  'app/api/cron/bylaws-sync/route.ts': 'export const GET = 1',
  'app/api/cron/rag-retry/route.ts': 'export const GET = 1',
  'app/api/cron/rag-stale-sweep/route.ts': 'export const GET = 1',
  'app/api/cron/standup-digest/route.ts': 'export const GET = 1',
  'components/assistant/Composer.tsx': 'export const C = 1',
  'components/assistant/ChatPanel.tsx': "import { C } from './Composer'",
  'next.config.mjs': 'export default {}',
  'render.yaml': 'services: []',
  'tsconfig.json': '{}',
  '.node-version': '22',
}
const closure = (r = repo) => computeClosure(Object.keys(r), (f: string) => r[f] ?? '')

test('chat route imports are followed (alias, relative, dynamic, export-from)', () => {
  const c = closure()
  for (const f of ['lib/assistant/prompts.ts', 'lib/assistant/rules/index.ts', 'lib/assistant/tools/bylaws.ts', 'lib/rag/qdrant.ts']) assert.ok(c.includes(f), f)
})
test('a change to lib/assistant/prompts.ts is answer-affecting', () => {
  assert.ok(answerHits(['lib/assistant/prompts.ts'], closure()).includes('lib/assistant/prompts.ts'))
})
test('judged-hashes.json, eval, workflows, docs are never answer-affecting', () => {
  const c = closure()
  for (const f of ['config/judged-hashes.json', 'lib/eval/scorers.ts', '.github/workflows/ci.yml', 'docs/README.md']) assert.ok(!c.includes(f), f)
})
test('dashboard, projects and payments are outside the closure', () => {
  const c = closure()
  for (const f of ['app/dashboard/page.tsx', 'components/projects/List.tsx', 'lib/payments.ts']) assert.ok(!c.includes(f), f)
})
test('services and package.json are always answer-affecting', () => {
  const c = closure()
  for (const f of ['services/rag-core/rag_core/rerank.py', 'package.json']) assert.ok(c.includes(f), f)
})
test('RT-P0A-07: config/flags.json is outside the closure (its values are inside config_hash, 06 section 1)', () => {
  assert.ok(!closure().includes('config/flags.json'))
})
test('RT-P0A-07: a diff touching only config/flags.json passes (ST0.02.05 TEST)', () => {
  assert.deepEqual(answerHits(['config/flags.json'], closure()), [])
})
test('a new import of lib/payments.ts from the chat path brings it into the closure', () => {
  const r = { ...repo, 'lib/assistant/prompts.ts': repo['lib/assistant/prompts.ts'] + "\nimport { pay } from '@/lib/payments'" }
  assert.ok(closure(r).includes('lib/payments.ts'))
})
test('RT-P0A-06: WhatsApp answer path is in the closure', () => {
  const c = closure()
  for (const f of ['app/api/whatsapp/incoming/route.ts', 'lib/assistant/whatsapp-handler.ts', 'lib/llm/generate.ts', 'lib/llm/provider.ts', 'lib/llm/circuit-breaker.ts']) assert.ok(c.includes(f), f)
})
test('RT-P0A-06: team-chat Forgie path is in the closure', () => {
  const c = closure()
  for (const f of ['lib/chat/service.ts', 'lib/chat/forgie.ts', 'lib/llm/generate.ts']) assert.ok(c.includes(f), f)
})
test('RT-P0A-06: every NAS route is in the closure (source, reindex, share, ...)', () => {
  const c = closure()
  for (const f of ['app/api/nas/source/route.ts', 'lib/nas/open.ts', 'app/api/nas/reindex/route.ts', 'app/api/nas/share/route.ts']) assert.ok(c.includes(f), f)
})
test('RT-P0A-06: index-changing crons are in, unrelated crons are out', () => {
  const c = closure()
  for (const f of ['app/api/cron/bylaws-sync/route.ts', 'app/api/cron/rag-retry/route.ts', 'app/api/cron/rag-stale-sweep/route.ts']) assert.ok(c.includes(f), f)
  assert.ok(!c.includes('app/api/cron/standup-digest/route.ts'))
})
test('RT-P0A-06: chat UI and build config are in the closure', () => {
  const c = closure()
  for (const f of ['components/assistant/Composer.tsx', 'components/assistant/ChatPanel.tsx', 'next.config.mjs', 'render.yaml', 'tsconfig.json', '.node-version']) assert.ok(c.includes(f), f)
})
test('RT-P0A-20: a test-only or README change under services/** is not answer-affecting', () => {
  const c = closure()
  assert.deepEqual(answerHits(['services/rag-core/tests/test_rerank.py', 'services/rag-core/README.md'], c), [])
  assert.deepEqual(answerHits(['services/rag-core/rag_core/rerank.py'], c), ['services/rag-core/rag_core/rerank.py'])
})
test('RT-P0A-20: a dynamic import that is not a plain string fails loudly', () => {
  const r = { ...repo, 'lib/assistant/prompts.ts': 'const name = "x"\nconst m = await import(`./rules/${name}`)' }
  assert.throws(() => closure(r), /dynamic import/)
  const r2 = { ...repo, 'lib/assistant/prompts.ts': 'const m = await import(modName)' }
  assert.throws(() => closure(r2), /dynamic import/)
})
test('RT-P0A-20: closureHash is the sha256 of the sorted list, stable and order-free', () => {
  const h = closureHash(['b', 'a'])
  assert.match(h, /^[0-9a-f]{64}$/)
  assert.equal(h, closureHash(['a', 'b']))
  assert.notEqual(h, closureHash(['a', 'c']))
})
test('importsOf and globToRegExp basics', () => {
  assert.deepEqual(importsOf("import a from './a'\nexport { b } from \"../b\"\nrequire('c')"), ['./a', '../b', 'c'])
  assert.ok(globToRegExp('app/api/nas/**').test('app/api/nas/bylaws/answer/route.ts'))
  assert.ok(!globToRegExp('components/workspace/Bylaws*').test('components/workspace/Other.tsx'))
})

// Regression on the real tree (RT-P0A-06): files known to change answers must be IN.
test('RT-P0A-06: on the real tree, the known answer files are in the closure', () => {
  const c: string[] = closureAt('HEAD')
  const must = [
    'lib/llm/generate.ts', 'lib/llm/provider.ts', 'lib/llm/circuit-breaker.ts', 'lib/chat/forgie.ts', 'lib/chat/service.ts',
    'lib/assistant/whatsapp-handler.ts', 'app/api/whatsapp/incoming/route.ts', 'app/api/nas/source/route.ts',
    'app/api/nas/reindex/route.ts', 'app/api/cron/bylaws-sync/route.ts', 'components/assistant/Composer.tsx',
    'next.config.mjs', 'render.yaml', 'tsconfig.json', '.node-version', 'middleware.ts', 'prisma/schema.prisma',
  ]
  const missing = must.filter((f) => !c.includes(f))
  assert.deepEqual(missing, [])
  for (const f of ['config/flags.json', 'config/judged-hashes.json']) assert.ok(!c.includes(f), f)
})
test('RT-P0A-20: the CLI takes a <sha> and prints the list hash', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const out = execFileSync(process.execPath, ['scripts/ops/answer-closure.mjs', head, '--hash'], { encoding: 'utf8' }).trim()
  assert.match(out, /^[0-9a-f]{64}$/)
  assert.equal(out, closureHash(closureAt(head)))
})
