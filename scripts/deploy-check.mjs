// Run before every push to main (gap F13). A push deploys production on
// Render, and a deploy restarts the app, which kills a bylaws or NAS reindex
// running inside it. This refuses (exit 1) while one is running.
//
//   node scripts/deploy-check.mjs [--env .env]
//
// Reads the production database in a READ ONLY transaction and prints only
// statuses and times. A run counts as running when its status is RUNNING and
// its heartbeat is less than 10 minutes old (older = interrupted, see
// lib/rag/reindex-runs.ts).
import fs from 'node:fs'
import { PrismaClient } from '@prisma/client'

const envFile = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : '.env'
const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]))
const url = env.DIRECT_URL || env.DATABASE_URL
if (!url) {
  console.error(`deploy-check: no DIRECT_URL or DATABASE_URL in ${envFile}`)
  process.exit(2)
}

const STALE_MS = 10 * 60 * 1000
const db = new PrismaClient({ datasourceUrl: url })
try {
  const rows = await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    return tx.$queryRawUnsafe(`
      SELECT 'bylaws' AS kind, status::text AS status, "startedAt", "heartbeatAt" FROM public."BylawsReindexRun" WHERE status::text = 'RUNNING'
      UNION ALL
      SELECT 'nas', status::text, "startedAt", "heartbeatAt" FROM public."NasReindexRun" WHERE status::text = 'RUNNING'`)
  })
  const now = Date.now()
  const live = rows.filter((r) => now - new Date(r.heartbeatAt).getTime() < STALE_MS)
  for (const r of rows) {
    const age = Math.round((now - new Date(r.heartbeatAt).getTime()) / 1000)
    console.log(`${r.kind} reindex RUNNING since ${new Date(r.startedAt).toISOString()}, heartbeat ${age}s ago${age * 1000 >= STALE_MS ? ' (stale: interrupted)' : ''}`)
  }
  if (live.length) {
    console.error('deploy-check: REFUSE - a reindex is running; a deploy now would kill it. Wait for it to finish.')
    process.exit(1)
  }
  console.log('deploy-check: OK - no reindex running.')
} catch (e) {
  console.error('deploy-check: could not read the run tables:', e instanceof Error ? e.message.split('\n')[0] : e)
  process.exit(2)
} finally {
  await db.$disconnect()
}
