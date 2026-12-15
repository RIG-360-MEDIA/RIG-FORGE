/**
 * The projection as a command (plan P2 ST2.04.01, AR2-06): the struct
 * pipeline (services/ingest/forge_ingest/projection.py) sends one document's
 * units on stdin and gets the payloads back, built by lib/registry/projection.ts
 * from the registry. The registry is read once per run (read only).
 *
 *   echo '{"organizationId":"trijya","server":"WD","path":"/x.pdf","fileName":"x.pdf","docId":"...","build":{...},"units":[...]}' \
 *     | npx tsx scripts/registry-project.ts [--env .env.local] [--collection bylaws]
 *
 * stdout: {"payloads":[...]} (exit 0) or {"error":"..."} (exit 1). Nothing
 * is written anywhere; the caller upserts the points.
 */
import { loadEnvFile } from './lib/sandbox-guard'
import { writeAndExit } from './lib/write-and-exit'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

async function readStdin(): Promise<string> {
  const parts: Buffer[] = []
  for await (const c of process.stdin) parts.push(c as Buffer)
  return Buffer.concat(parts).toString('utf8')
}

async function main(): Promise<string> {
  loadEnvFile(opt('env', '.env.local'))
  const { project, projectionDocs } = await import('../lib/registry/projection')
  const { loadRegistryRowsV2 } = await import('../lib/registry/projection-store')
  const { PrismaClient } = await import('@prisma/client')
  const req = JSON.parse(await readStdin()) as {
    organizationId?: string; server?: string; path?: string; fileName?: string; docId?: string
    build?: Record<string, string | null>; units?: unknown[]
  }
  for (const k of ['organizationId', 'server', 'path', 'fileName', 'docId'] as const) {
    if (typeof req[k] !== 'string' || !req[k]) throw new Error(`request: ${k} is required`)
  }
  if (!Array.isArray(req.units)) throw new Error('request: units must be a list')
  const db = new PrismaClient()
  try {
    const docs = projectionDocs(await loadRegistryRowsV2(db, req.organizationId!, opt('collection', 'bylaws')))
    const doc = docs.get(req.docId!)
    if (!doc) throw new Error(`ProjectionInvariantError: document ${req.docId} is not in the registry`)
    const payloads = project(
      { organizationId: req.organizationId!, server: req.server!, path: req.path!, fileName: req.fileName!, build: req.build },
      doc, req.units as Parameters<typeof project>[2],
    )
    return JSON.stringify({ payloads })
  } finally {
    await db.$disconnect()
  }
}

// Exit only after stdout is flushed: the reply can be megabytes (writeAndExit).
main().then((reply) => writeAndExit(reply, 0), (e: Error) => {
  writeAndExit(JSON.stringify({ error: `${e.name}: ${e.message}`.slice(0, 500) }), 1)
})
