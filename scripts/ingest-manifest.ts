/**
 * Export the document list for one corpus from the registry (RagDocument) to a
 * JSON manifest that services/ingest reads on TRIJYA-3 (plan S3.1 a). Read
 * only. The ingest worker never talks to the database itself: the manifest
 * carries the metadata for the chunk prefix (state, authority, type, status).
 *
 *   npx tsx scripts/ingest-manifest.ts --out <file> [--corpus bylaws] [--env .env.local] [--org trijya]
 *
 * Refuses a DATABASE_URL that is not the sandbox schema (dev_perm) unless
 * --any-schema is given (reading production is harmless, but this keeps the
 * sandbox the default habit).
 */
import fs from 'node:fs'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env.local')
const org = opt('org', 'trijya')
const corpus = opt('corpus', 'bylaws')
const out = opt('out', '')

for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main() {
  if (!out) throw new Error('--out <file> is required')
  if (!/[?&]schema=dev_perm(&|$)/.test(process.env.DATABASE_URL ?? '') && !argv.includes('--any-schema')) {
    throw new Error('DATABASE_URL is not the sandbox (schema=dev_perm); pass --any-schema to read another schema')
  }
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const rows = await runWithOrg(org, () =>
    prisma.ragDocument.findMany({
      where: { organizationId: org, collection: corpus },
      select: {
        id: true, server: true, path: true, fileName: true, title: true, jurisdictionState: true, jurisdictionCity: true,
        authority: true, docType: true, status: true, year: true, languages: true, reviewStatus: true,
      },
      orderBy: { path: 'asc' },
    }),
  )
  const manifest = { corpus, organizationId: org, exportedAt: new Date().toISOString(), documents: rows }
  fs.writeFileSync(out, JSON.stringify(manifest, null, 1))
  const byState = new Map<string, number>()
  for (const r of rows) byState.set(r.jurisdictionState ?? '(none)', (byState.get(r.jurisdictionState ?? '(none)') ?? 0) + 1)
  console.log(JSON.stringify({ corpus, documents: rows.length, states: byState.size, out }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
