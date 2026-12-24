// Every example told to a model has a question or a reason, the questions work, and a worker that copies is caught.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { askExample, exampleFor, EXAMPLES, findExamples, TRIALS } from '../../coworkers-lab/exam/examples'
import { today } from '../../coworkers-lab/exam/lane'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })

test('every example in the texts for a model has a question or a reason', () => {
  const found = findExamples()
  assert.ok(found.length >= 12, `only ${found.length} found, so the search is broken`)
  assert.deepEqual(found.filter((f) => !exampleFor(f)).map((f) => `${f.file}: ${f.phrase}`), [], 'write a question for these in examples.ts')
  for (const e of TRIALS) assert.ok(found.some((f) => f.phrase.startsWith(e.starts)), `no text holds this example any more: ${e.starts}`)
  assert.equal(new Set(EXAMPLES.map((e) => e.starts)).size, EXAMPLES.length)
})

test('the search sees strings and templates, and no comments', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'examples-'))
  try {
    writeFileSync(path.join(dir, 'a.ts'), '// such as comment\nexport const a = "Take one, such as blue"\nexport const b = (n: number) => `Take ${n}, for example green ones`\nexport const c = \'Answer {"ok":"yes"}\'\n/** e.g. doc */\n')
    assert.deepEqual(findExamples(dir).map((f) => f.phrase), ['blue', 'green ones', '{"ok":"yes"}'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the honest worker uses no detail of an example, and the copying one is caught each time', { skip }, async () => {
  for (let i = 0; i < TRIALS.length; i++) {
    const good = await askExample(t, i, 'careful', today())
    assert.deepEqual({ leaked: good.leaked, right: good.right, errors: good.errors }, { leaked: [], right: true, errors: [] }, `${good.example}: ${good.said}`)
    const bad = await askExample(t, i, 'copies', today())
    assert.ok(bad.leaked.length > 0, `${bad.example}: the copy was not seen`)
  }
})
