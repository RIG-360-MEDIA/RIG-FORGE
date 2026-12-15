// Fresh-process helper for tests/integration/kill-switch-route.test.ts.
// Loads ONE route module and nothing else of the app (as a server bundle that
// never loaded the admin override route would), optionally calls its POST
// with the given session cookie, then reports what the flag runtime saw:
// whether a process override cache is registered, and every flag read the
// route made (first and last read, value and source).
//
//   node --import tsx tests/integration/fixtures/answer-route-child.ts <route.ts> load|call
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { NextRequest } from 'next/server'

async function main(): Promise<void> {
  const [routeFile, mode] = process.argv.slice(2)
  if (!routeFile || (mode !== 'load' && mode !== 'call')) throw new Error('usage: answer-route-child.ts <route.ts> load|call')
  const route = (await import(pathToFileURL(resolve(routeFile)).href)) as { POST?: (r: NextRequest) => Promise<Response> }
  let status: number | null = null
  if (mode === 'call') {
    if (!route.POST) throw new Error(`${routeFile} has no POST`)
    const req = new NextRequest('http://localhost/api/route-under-test', {
      method: 'POST',
      headers: { cookie: `forge-token=${process.env.TEST_FORGE_TOKEN ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'front setback for a residential plot on a 12 m road' }),
    })
    const res = await route.POST(req)
    status = res.status
    await res.text().catch(() => '')
  }
  // Read through globalThis on purpose: this is how another bundle in the same process would see it.
  const slot = (globalThis as Record<symbol, { cache?: unknown; reads?: Map<string, unknown> } | undefined>)[Symbol.for('forge.flagRuntime')]
  const reads = slot?.reads ? Object.fromEntries(slot.reads) : {}
  process.stdout.write(`\nCHILD-RESULT ${JSON.stringify({ status, cache: !!slot?.cache, reads })}\n`)
}

main().then(() => process.exit(0), (e: unknown) => {
  process.stderr.write(`child failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`)
  process.exit(2)
})
