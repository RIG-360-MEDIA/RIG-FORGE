// Run before every forward deploy of main (gap F13, plan ST0.02.04 / C-04). A deploy
// restarts the app, which kills a bylaws or NAS reindex running inside it, and a deploy
// during a t3 index build can serve code against a half-built index. This refuses (exit 1)
// while either is running, and refuses (exit 2) when the database cannot be read or the
// build-lock table cannot be seen (missing when required, or its sentinel row invisible).
//
//   node scripts/deploy-check.mjs [--env <file>] [--require-lock-table]
//
// Database URL, in this order: an explicit --env file (DEPLOY_CHECK_DATABASE_URL, DIRECT_URL
// or DATABASE_URL in it); else the DEPLOY_CHECK_DATABASE_URL environment variable (the
// deploy workflow's read-only role); else .env. The source used is printed, never the URL.
// Reads in a READ ONLY transaction and prints only statuses and times. The decision is the
// pure function in scripts/ops/deploy-decision.mjs (unit-tested); the read is
// scripts/ops/deploy-read.mjs (integration-tested against Postgres as the read-only role).
//
// Rollback deploys are NOT decided here: the deploy workflow (scripts/ops/deploy-gate.mjs)
// verifies them from GitHub's own run history and origin/main, never from a local file.
import fs from 'node:fs'
import { decideDeploy } from './ops/deploy-decision.mjs'
import { readDeployState } from './ops/deploy-read.mjs'

const argv = process.argv.slice(2)
if (argv.includes('--rollback')) {
  console.error('deploy-check: --rollback is no longer accepted here; rollbacks go through the Deploy workflow (scripts/ops/deploy-gate.mjs), which verifies them against the served-commit history.')
  process.exit(2)
}
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const parseEnvFile = (file) => Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]))
const fromFile = (vars) => vars.DEPLOY_CHECK_DATABASE_URL || vars.DIRECT_URL || vars.DATABASE_URL

function databaseUrl() {
  const explicit = arg('--env')
  if (explicit) {
    if (!fs.existsSync(explicit)) return { error: `env file ${explicit} not found` }
    const url = fromFile(parseEnvFile(explicit))
    return url ? { url, source: `--env ${explicit}` } : { error: `no DEPLOY_CHECK_DATABASE_URL, DIRECT_URL or DATABASE_URL in ${explicit}` }
  }
  if (process.env.DEPLOY_CHECK_DATABASE_URL) return { url: process.env.DEPLOY_CHECK_DATABASE_URL, source: 'env DEPLOY_CHECK_DATABASE_URL' }
  const url = fs.existsSync('.env') ? fromFile(parseEnvFile('.env')) : undefined
  return url ? { url, source: '.env' } : { error: 'no DEPLOY_CHECK_DATABASE_URL in the environment and no database URL in .env' }
}

const db = databaseUrl()
if (db.error) {
  console.error(`deploy-check: REFUSE - ${db.error}`)
  process.exit(2)
}
console.log(`deploy-check: database URL from ${db.source}`)

const input = { now: Date.now() }
// Prisma is imported only here, so a broken install never blocks the scripts that do not read the DB.
const { PrismaClient } = await import('@prisma/client')
const client = new PrismaClient({ datasourceUrl: db.url })
try {
  const s = await readDeployState(client)
  input.runs = s.runs
  input.locks = s.locks
  input.lockTable = { ...s.lockTable, required: argv.includes('--require-lock-table') }
} catch (e) {
  // The run log is public (public repo): no URL or host name in the message.
  input.dbError = (e instanceof Error ? e.message.split('\n')[0] : String(e))
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '<db-url>').replace(/\b[\w-]+(?:\.[\w-]+)+(?::\d+)?\b/g, '<db-host>')
} finally {
  await client.$disconnect()
}

const d = decideDeploy(input)
for (const l of d.lines) (d.ok ? console.log : console.error)(l)
process.exit(d.code)
