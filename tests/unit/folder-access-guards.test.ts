// Static guard (gap A4): every NAS route that serves, searches, lists or
// writes a file path, and every assistant NAS path, applies the folder access
// policies. A new route that skips them fails here.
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

const NAS = join('app', 'api', 'nas')
// Not per-file access, with the reason:
const EXEMPT = new Map<string, string>([
  [join(NAS, 'servers', 'route.ts'), 'lists NAS drive names only'],
  [join(NAS, 'reindex', 'route.ts'), 'admin-only index maintenance'],
  [join(NAS, 'shared', 'route.ts'), 'public share link: the policy is checked when the link is minted (share route); links last at most 30 days'],
  [join(NAS, 'bylaws', 'answer', 'route.ts'), 'bylaws library is firm-wide (public regulations)'],
  [join(NAS, 'bylaws', 'search', 'route.ts'), 'bylaws library is firm-wide (public regulations)'],
  [join(NAS, 'bylaws', 'central', 'route.ts'), 'bylaws library is firm-wide (public regulations)'],
  [join(NAS, 'bylaws', 'states', 'route.ts'), 'bylaws library is firm-wide (public regulations)'],
  [join(NAS, 'bylaws', 'documents', 'route.ts'), 'bylaws library is firm-wide (public regulations): newest-first document list'],
  [join(NAS, 'bylaws', 'reindex', 'route.ts'), 'admin-only index maintenance'],
])

const CHECK = /folderAccessOrError\(|folderAccessFor\(/

test('A4: every NAS file route applies the folder access policies', () => {
  const files = routes(NAS)
  assert.ok(files.length >= 15, `found only ${files.length} routes`)
  const unlisted = files.filter((f) => !EXEMPT.has(f) && !CHECK.test(readFileSync(f, 'utf8')))
  assert.deepEqual(unlisted, [], 'these NAS routes skip folder access policies; call folderAccessOrError (or add a reasoned exemption)')
  for (const f of EXEMPT.keys()) assert.ok(files.includes(f), `exempt route no longer exists: ${f}`)
})

test('A4: a refused file is refused before the NAS is asked for it', () => {
  for (const name of ['download', 'source', 'share', 'share-email', 'upload', 'list', 'search']) {
    const src = readFileSync(join(NAS, name, 'route.ts'), 'utf8')
    const check = src.search(/\.canRead\(/)
    const fetch = src.search(/nas(Download|FetchBytes|List|Search|Locate|Upload)\(|getPassage\(|signShareToken\(/)
    assert.ok(check > 0, `${name}: no canRead check`)
    assert.ok(fetch < 0 || check < fetch, `${name}: the NAS is called before the access check`)
  }
})

test('A4: assistant NAS tools, fast lanes and the document answer path apply the policies', () => {
  const tools = readFileSync(join('lib', 'assistant', 'tools', 'nas.ts'), 'utf8')
  assert.match(tools, /export function buildNasTools\(caller/)
  // Each tool that touches files checks access.
  for (const t of ['nas_list', 'nas_search', 'nas_read', 'nas_semantic_search']) {
    const start = tools.indexOf(`${t}: tool(`)
    const next = tools.indexOf(': tool(', start + t.length + 7)
    const body = tools.slice(start, next < 0 ? undefined : next)
    assert.match(body, /access\(\)/, `${t} does not check folder access`)
  }
  const fast = readFileSync(join('lib', 'nas', 'fastlane.ts'), 'utf8')
  assert.equal((fast.match(/folderAccessFor\(userId\)/g) ?? []).length, 2, 'both fast lanes check access')
  const route = readFileSync(join('app', 'api', 'assistant', 'message', 'route.ts'), 'utf8')
  assert.match(route, /tryNasFastLane\(args\.content, args\.user\.id\)/)
  assert.match(route, /tryNasReadIntent\(args\.content, args\.user\.id\)/)
  assert.match(route, /folderAccessFor\(userId\)/, 'document answers filter NAS passages')
  assert.match(route, /plan\.restrict\(await widerRetrieval/, 'the wider second search is filtered too')
  assert.match(readFileSync(join('lib', 'assistant', 'ai-sdk-tools.ts'), 'utf8'), /buildNasTools\(caller\)/)
})
