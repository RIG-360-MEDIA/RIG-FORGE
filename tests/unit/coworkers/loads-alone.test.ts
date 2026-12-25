// A freshly started server loads the code of an address when somebody asks for it first. Files that load each other in a circle
// can then miss a value that is not there yet, and which address comes first is chance. So each is loaded here as the first one.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'

const HERE = 'app/api/coworkers'
const load = createRequire(import.meta.url)

test('every address of the coworkers loads, also when it is the first one asked for', { timeout: 300_000 }, () => {
  const routes = (readdirSync(HERE, { recursive: true }) as string[]).filter((f) => /(?:^|[\\/])route\.ts$/.test(f)).map((f) => path.resolve(HERE, f))
  const forget = (): void => { for (const f of Object.keys(load.cache)) if (!f.includes('node_modules')) delete load.cache[f] }
  const broken: string[] = []
  for (const r of routes) {
    forget()
    try { load(r) } catch (e) { broken.push(`${path.relative(HERE, r)}: ${String(e).split('\n')[0]}`) }
  }
  assert.ok(routes.length > 150, String(routes.length))
  assert.deepEqual(broken, [])
})
