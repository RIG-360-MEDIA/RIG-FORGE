// Static guards: a new data route cannot quietly skip the platform checks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function routes(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...routes(p))
    else if (name === 'route.ts') out.push(p)
  }
  return out
}

// Public by design: anyone with a share link may download (token checked in the route).
const PUBLIC_ROUTES = new Set([join('app', 'api', 'nas', 'shared', 'route.ts')])

test('A5: search, file and assistant routes check that the user is still active', () => {
  const files = [...routes(join('app', 'api', 'nas')), ...routes(join('app', 'api', 'assistant'))]
  assert.ok(files.length >= 19, `found only ${files.length} routes`)
  const bad = files.filter((f) => {
    if (PUBLIC_ROUTES.has(f)) return false
    const src = readFileSync(f, 'utf8')
    const live = /verifyActiveToken\(|authenticateActive\(|authenticateCapable\(/.test(src)
    return /(?<![\w.])verifyToken\(/.test(src) || !live
  })
  assert.deepEqual(bad, [], 'these routes trust the token alone; use verifyActiveToken')
})
