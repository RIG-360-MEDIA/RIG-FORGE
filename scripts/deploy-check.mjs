// Run before every deploy of main (gap F13, plan ST0.02.04 / C-04). A deploy restarts
// the app, which kills a bylaws or NAS reindex running inside it, and a deploy during a
// t3 index build can serve code against a half-built index. This refuses (exit 1) while
// either is running, and refuses (exit 2) when the database cannot be read.
//
//   node scripts/deploy-check.mjs [--env .env] [--rollback <commit-sha>]
//
// Reads the production database in a READ ONLY transaction and prints only statuses and
// times. The decision itself is the pure function in scripts/ops/deploy-decision.mjs
// (unit-tested). --rollback: allowed even during a build only for a commit listed in
// config/judged-hashes.json as previously served with its (code_tree_hash, config_hash)
// pair (rollback class, plan 06 LG-3); anything else marked rollback is refused.
import fs from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { decideDeploy } from './ops/deploy-decision.mjs'

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const envFile = arg('--env') ?? '.env'
const fileEnv = fs.existsSync(envFile)
  ? Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]))
  : {}
// In the deploy workflow the URL comes from the environment (a read-only role), not a file.
const url = process.env.DEPLOY_CHECK_DATABASE_URL || fileEnv.DIRECT_URL || fileEnv.DATABASE_URL
const rollbackSha = arg('--rollback')

function rollbackInput(sha) {
  if (!sha) return null
  let entries = []
  try { entries = JSON.parse(fs.readFileSync('config/judged-hashes.json', 'utf8')).pairs ?? [] } catch { entries = [] }
  const e = entries.find((p) => p.commit === sha)
  return { claimed: true, previouslyServed: !!e?.served, pairRecorded: !!(e?.code_tree_hash && e?.config_hash) }
}

const input = { now: Date.now(), rollback: rollbackInput(rollbackSha) }
if (!input.rollback) {
  if (!url) {
    console.error(`deploy-check: no DEPLOY_CHECK_DATABASE_URL, DIRECT_URL or DATABASE_URL (env file ${envFile})`)
    process.exit(2)
  }
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const { runs, locks } = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const runs = await tx.$queryRawUnsafe(`
        SELECT 'bylaws' AS kind, "startedAt", "heartbeatAt" FROM public."BylawsReindexRun" WHERE status::text = 'RUNNING'
        UNION ALL
        SELECT 'nas', "startedAt", "heartbeatAt" FROM public."NasReindexRun" WHERE status::text = 'RUNNING'`)
      const [{ present }] = await tx.$queryRawUnsafe(`SELECT to_regclass('public."ForgeBuildLock"') IS NOT NULL AS present`)
      const locks = present
        ? await tx.$queryRawUnsafe(`SELECT id, kind, holder, "startedAt", "heartbeatAt" FROM public."ForgeBuildLock" WHERE "releasedAt" IS NULL`)
        : []
      if (!present) console.log('deploy-check: note - ForgeBuildLock table not present yet (SQL 2026-12-15-forge-build-lock.sql pending, OWN-08); build locks not checked.')
      return { runs, locks }
    })
    input.runs = runs
    input.locks = locks
  } catch (e) {
    input.dbError = e instanceof Error ? e.message.split('\n')[0] : String(e)
  } finally {
    await db.$disconnect()
  }
}

const d = decideDeploy(input)
for (const l of d.lines) (d.ok ? console.log : console.error)(l)
if (d.alert) console.log('::warning::deploy-check rollback-class decision; alert raised')
process.exit(d.code)
