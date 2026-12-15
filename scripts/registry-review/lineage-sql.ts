/**
 * Lineage correction SQL from the architect-reviewed pack (plan P2
 * ST2.02.03, AR2-02 and its revert AR2-14). Reads the registry read-only (the
 * "before" values and row versions), writes
 *   prisma/manual/<date>-rag-lineage-corrections.sql          (explicit ids, version-guarded)
 *   prisma/manual/revert/<date>-rag-lineage-corrections.revert.sql
 * and appends "!<file>" to prisma/manual/ORDER.txt (a data change: applied
 * only with --include-data-changes and the owner's OK). Run lineage-check.ts
 * first. Nothing is applied here.
 *
 *   npx tsx scripts/registry-review/lineage-sql.ts --pack lineage-reviewed.csv --date YYYY-MM-DD [--env .env.local] [--org trijya] [--dry]
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

async function main(): Promise<number> {
  loadEnvFile(opt('env', '.env.local'))
  const date = opt('date', '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date YYYY-MM-DD is required')
  const org = opt('org', 'trijya')
  const { emitCorrectionsSql } = await import('../../lib/registry/lineage')
  const { loadLineageRows } = await import('../../lib/registry/lineage-store')
  const { parseCsv } = await import('../../lib/registry/csv')
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  try {
    const before = new Map((await loadLineageRows(db, org)).map((r) => [r.id, r]))
    const pack = parseCsv(fs.readFileSync(opt('pack', ''), 'utf8'))
    const reviewed = pack.map((p) => ({
      docId: p.docId!, decision: p.decision ?? '', status: p.status || p.proposedStatus || '', successor: p.successor || p.proposedSuccessor || null,
      familyId: p.familyId || null, workId: p.workId || null, validFrom: p.validFrom || null, validTo: p.validTo || null,
      reviewer: p.reviewer ?? '', reviewedAt: p.reviewedAt ?? '', note: p.note ?? '',
    }))
    const file = `${date}-rag-lineage-corrections.sql`
    const res = emitCorrectionsSql(reviewed, before, { organizationId: org, file })
    console.log(JSON.stringify({ file, applied: res.applied.length, skipped: res.skipped.length, skippedWhy: res.skipped.slice(0, 20) }))
    if (argv.includes('--dry')) return 0
    const dir = path.join('prisma', 'manual')
    fs.writeFileSync(path.join(dir, file), res.forward)
    fs.mkdirSync(path.join(dir, 'revert'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'revert', file.replace(/\.sql$/, '.revert.sql')), res.revert)
    const order = fs.readFileSync(path.join(dir, 'ORDER.txt'), 'utf8')
    if (!order.split(/\r?\n/).includes(res.orderLine)) fs.appendFileSync(path.join(dir, 'ORDER.txt'), `${order.endsWith('\n') ? '' : '\n'}${res.orderLine}\n`)
    return 0
  } finally {
    await db.$disconnect()
  }
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`lineage-sql: ${e.message.slice(0, 300)}`); process.exit(1) })
