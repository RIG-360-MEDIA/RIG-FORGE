/**
 * Record a versioned collection built by services/ingest in RagIndexVersion
 * (plan S3.2), with live = false: the app keeps reading its current
 * collection until the owner promotes this one. Sandbox only (schema
 * dev_perm); refuses any other DATABASE_URL.
 *
 *   npx tsx scripts/ingest-register.ts --build <build.json> [--gate <gate.json>] [--env .env.local]
 *
 * build.json is written by `python -m forge_ingest summary` on TRIJYA-3.
 */
import fs from 'node:fs'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env.local')
const buildFile = opt('build', '')
const gateFile = opt('gate', '')

for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

const VERSIONED = /^[a-z][a-z0-9]{1,30}__e5__[a-z][a-z0-9]{1,20}__\d{8}[a-z]?$/

async function main() {
  if (!/[?&]schema=dev_perm(&|$)/.test(process.env.DATABASE_URL ?? '')) {
    throw new Error('refusing: DATABASE_URL is not the sandbox (schema=dev_perm); production rows need the owner')
  }
  const b = JSON.parse(fs.readFileSync(buildFile, 'utf8'))
  if (!VERSIONED.test(b.collection)) throw new Error(`not a versioned collection: ${b.collection}`)
  const gate = gateFile ? JSON.parse(fs.readFileSync(gateFile, 'utf8')) : null
  const notes = `services/ingest ${b.parserVersion}; ${b.points} points; files ${JSON.stringify(b.files)}; not live until promoted by the owner`
  const { prisma } = await import('../lib/db')
  const n = await prisma.$executeRawUnsafe(
    `INSERT INTO "RagIndexVersion" ("id", "collection", "alias", "embedder", "dims", "queryPrefix", "passagePrefix", "chunker", "qdrantVersion", "live", "goldResult", "notes", "builtAt")
     VALUES ($1, $1, NULL, $2, $3, $4, $5, $6, $7, false, $8::jsonb, $9, $10::timestamp)
     ON CONFLICT ("id") DO UPDATE SET "chunker" = EXCLUDED."chunker", "goldResult" = EXCLUDED."goldResult", "notes" = EXCLUDED."notes", "builtAt" = EXCLUDED."builtAt"`,
    b.collection, b.embedder, b.dims, b.queryPrefix, b.passagePrefix, b.chunker, b.qdrantVersion,
    JSON.stringify(gate ? { verdict: gate.verdict, checks: gate.checks, golden: { candidate: gate.golden.candidate.rate, baseline: gate.golden.baseline.rate } } : null),
    notes, new Date(b.builtAt.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).toISOString(),
  )
  const row = await prisma.$queryRawUnsafe<Array<{ collection: string; live: boolean }>>(
    `SELECT "collection", "live" FROM "RagIndexVersion" WHERE "id" = $1`, b.collection,
  )
  console.log(JSON.stringify({ written: n, row: row[0] }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
