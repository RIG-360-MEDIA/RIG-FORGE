// The repository once held real staff logins. Fails, naming file and line only, if one comes back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

// Test fixtures with made-up accounts on a sandbox.
const ALLOWED = [/^tests\/suite\//, /^tests\/unit\//, /^tests\/integration\//, /^tests\/coworkers-lab\//, /^tests\/e2e\/full-audit\.spec\.ts$/]
const NAMED = /\b\w*(?:password|passwd|_pass|PASS(?!key))\w*\s*[:=]\s*(['"`])(?!wrong)(?=[^'"`]*[A-Za-z0-9])[^'"`\s$<]{6,}\1/i
const LOOKS_LIKE_PASSWORD = /(['"`])(?=[^'"`]*[a-z])(?=[^'"`]*[A-Z])(?=[^'"`]*\d)(?=[^'"`]*[@!#$%&*])[A-Za-z0-9@!#$%&*]{8,24}\1/

test('no login is written in the code', () => {
  const files = execFileSync('git', ['ls-files', '*.ts', '*.tsx', '*.js', '*.mjs', '*.mts', '*.py', '*.sh'], { encoding: 'utf8' })
    .split('\n').filter((f) => f && existsSync(f) && !ALLOWED.some((a) => a.test(f)))
  const hits = files.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .flatMap((line, i) => (NAMED.test(line) || LOOKS_LIKE_PASSWORD.test(line) ? [`${f}:${i + 1}`] : [])))
  assert.deepEqual(hits, [])
})

test('no personal mailbox is written in what Forgie is told', () => {
  const files = execFileSync('git', ['ls-files', 'lib/assistant'], { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f))
  const hits = files.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .flatMap((line, i) => (/[a-z0-9._%+-]{3,}@(gmail|yahoo|outlook|hotmail)\./i.test(line) ? [`${f}:${i + 1}`] : [])))
  assert.deepEqual(hits, [])
})
