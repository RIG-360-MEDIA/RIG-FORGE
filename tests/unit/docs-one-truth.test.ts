// One truth: every page is listed, no link is dead, and no second status, plan or hand-off file appears.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const pages = execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f))
const current = pages.filter((f) => (f.startsWith('docs/') && !f.startsWith('docs/archive/')) || ['CLAUDE.md', 'README.md'].includes(f))
const slash = (p: string) => normalize(p).replace(/\\/g, '/')

test('every page in docs is listed in docs/README.md or stands in a listed folder', () => {
  const index = readFileSync('docs/README.md', 'utf8')
  const missing = pages.filter((f) => f.startsWith('docs/') && f !== 'docs/README.md')
    .filter((f) => { const rest = f.slice(5); const top = rest.includes('/') ? `(${rest.split('/')[0]}/` : `(${rest})`; return !index.includes(top) })
  assert.deepEqual(missing, [])
})

test('links between current pages lead somewhere', () => {
  const dead = current.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)/g)]
    .filter((m) => !existsSync(slash(join(dirname(f), m[1]))))
    .map((m) => `${f} -> ${m[1]}`))
  assert.deepEqual(dead, [])
})

test('there is one status page, and plans and hand-offs are only in the archive', () => {
  const extra = pages.filter((f) => !f.startsWith('docs/archive/') && f !== 'docs/STATUS.md')
    .filter((f) => /(^|[/_-])(status|hand-?off|plan|roadmap|todo|changes)([_.-]|$)/i.test(f.split('/').pop() ?? ''))
  assert.deepEqual(extra, [])
})

test('the status page says when it was checked', () => {
  assert.match(readFileSync('docs/STATUS.md', 'utf8'), /\*\*Checked: \d{1,2} [A-Z][a-z]+ \d{4}\.\*\*/)
})
