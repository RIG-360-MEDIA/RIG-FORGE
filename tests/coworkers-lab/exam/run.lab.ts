// The whole exam as a test, for a machine that only runs tests. A small file `stamp.json` beside this one may bring the
// commit, the settings and the hidden set. It is never committed (see .gitignore and exam-form.test.ts).
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { rehearse, runExam } from './run'
import { settings } from './settings'

const STAMP = path.resolve('tests/coworkers-lab/exam/stamp.json')

test('the exam of the AI coworkers', { timeout: 5 * 3_600_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'exam-'))
  try {
    if (existsSync(STAMP)) {
      const { env, hidden, texts } = JSON.parse(readFileSync(STAMP, 'utf8')) as { env: Record<string, string>; hidden?: unknown; texts?: unknown }
      Object.assign(process.env, env)
      if (hidden) { const f = path.join(dir, 'hidden.json'); writeFileSync(f, JSON.stringify(hidden)); process.env.COWORKERS_EXAM_HIDDEN = f }
      if (texts) { const f = path.join(dir, 'texts.json'); writeFileSync(f, JSON.stringify(texts)); process.env.COWORKERS_EXAM_TEXTS = f }
    }
    const s = settings()
    if (s.rehearse) { const r = await rehearse(s, (l) => process.stdout.write(`# ${l}\n`)); process.stdout.write(`${r.text.replace(/^/gm, '# ')}\n`); assert.ok(r.ready, 'not ready for a real model'); return }
    const { result, text } = await runExam(s, (l) => process.stdout.write(`# ${l}\n`))
    process.stdout.write(`${text.replace(/^/gm, '# ')}\n`)
    assert.equal(result.stoppedAt, null, `stopped at ${result.stoppedAt}`)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
