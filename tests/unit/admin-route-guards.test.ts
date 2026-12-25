// Static guard: every handler of the knowledge admin routes checks for an
// admin (live role from the database) before doing anything.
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

test('knowledge admin routes: one requireAdmin per handler, first thing', () => {
  const dirs = ['registry', 'rules', 'feedback', 'folder-policies', 'privacy', 'audit'].map((d) => join('app', 'api', 'admin', d))
  const dirs = ['registry', 'rules', 'feedback', 'folder-policies', 'privacy', 'shelf'].map((d) => join('app', 'api', 'admin', d))
  const files = dirs.flatMap(routes)
  assert.ok(files.length >= 11, `found only ${files.length} routes`)
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    const handlers = [...src.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\(/g)]
    assert.ok(handlers.length > 0, `${f}: no handler`)
    for (const h of handlers) {
      const body = src.slice(h.index!, h.index! + 400)
      assert.match(body, /await requireAdmin\(request\)\s*\n\s*if \(caller instanceof Response\) return caller/, `${f} ${h[1]}: requireAdmin is not the first check`)
    }
  }
})

test('erasure for real needs a Super Admin and a typed confirmation', () => {
  const src = readFileSync(join('app', 'api', 'admin', 'privacy', 'erase', 'route.ts'), 'utf8')
  assert.match(src, /const dryRun = body\.dryRun !== false/, 'dry run is the default')
  assert.match(src, /caller\.role !== 'SUPER_ADMIN'/)
  assert.match(src, /body\.confirm !== userId/)
})

test('the retention cron is protected by CRON_SECRET', () => {
  const src = readFileSync(join('app', 'api', 'cron', 'rag-retention', 'route.ts'), 'utf8')
  assert.match(src, /if \(!isCronAuthorized\(request\)\) return errorResponse\('Unauthorized', 401\)/)
})
