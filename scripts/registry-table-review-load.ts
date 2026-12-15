/**
 * Load the struct v2 table review queue (services/ingest report:
 * table-review.jsonl; plan P2 ST2.06.03, AR2-10) into RagTableReview.
 * SANDBOX ONLY: the database URL must point at the dev_perm schema;
 * production rows come through the owner's apply. Upserts by table id (safe
 * to run again); a row a person already reviewed keeps its status, reviewer
 * and note, only its checks and priority are refreshed while it is open.
 *
 *   npx tsx scripts/registry-table-review-load.ts <table-review.jsonl> [--env .env.local] [--org trijya] [--dry]
 */
import fs from 'node:fs'

import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

interface Row { id: string; documentId: string; page: number; pageEnd: number | null; failedChecks: string[]; priority: number }

function valid(r: Row): boolean {
  return typeof r.id === 'string' && !!r.id && typeof r.documentId === 'string' && !!r.documentId && Number.isInteger(r.page) && r.page >= 1
    && Array.isArray(r.failedChecks) && r.failedChecks.length > 0 && Number.isInteger(r.priority) && r.priority >= 1 && r.priority <= 9
}

async function main(): Promise<number> {
  const file = argv.find((a) => a.endsWith('.jsonl'))
  if (!file) throw new Error('usage: registry-table-review-load.ts <table-review.jsonl>')
  loadEnvFile(opt('env', '.env.local'))
  const url = requireSandboxUrl(process.env.DIRECT_URL || process.env.DATABASE_URL)
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Row)
  const bad = rows.filter((r) => !valid(r))
  if (bad.length) throw new Error(`${bad.length} invalid row(s); first ${JSON.stringify(bad[0]).slice(0, 200)}`)
  if (argv.includes('--dry')) { console.log(JSON.stringify({ dry: true, rows: rows.length, byPriority: rows.reduce<Record<number, number>>((a, r) => ({ ...a, [r.priority]: (a[r.priority] ?? 0) + 1 }), {}) })); return 0 }
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: url })
  const org = opt('org', 'trijya')
  try {
    for (const r of rows) {
      await db.$executeRawUnsafe(
        `INSERT INTO "RagTableReview" ("id", "organizationId", "documentId", "page", "pageEnd", "failedChecks", "priority")
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7)
         ON CONFLICT ("id") DO UPDATE SET "failedChecks" = EXCLUDED."failedChecks", "priority" = EXCLUDED."priority",
           "page" = EXCLUDED."page", "pageEnd" = EXCLUDED."pageEnd", "updatedAt" = now()
         WHERE "RagTableReview"."status" = 'open'`,
        r.id, org, r.documentId, r.page, r.pageEnd ?? null, r.failedChecks, r.priority,
      )
    }
  } finally {
    await db.$disconnect()
  }
  console.log(JSON.stringify({ loaded: rows.length }))
  return 0
}

main().then((code) => process.exit(code), (e: Error) => { console.error(`table-review-load: ${e.message.slice(0, 300)}`); process.exit(1) })
