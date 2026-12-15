/**
 * Lineage consistency check (plan P2 ST2.02.02): the registry as it would be
 * after the reviewed pack is applied must have no supersession cycle, no two
 * approved in-force editions of one work overlapping, and no superseded
 * edition without a successor or a "successor not in library" note.
 * Read only.
 *
 *   npx tsx scripts/registry-review/lineage-check.ts --pack lineage-reviewed.csv [--env .env.local] [--org trijya]
 *
 * Exit 0: no error (lineage-check.txt says 0). Exit 1: errors listed (back
 * to the architect with the conflicting rows only).
 */
import fs from 'node:fs'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

async function main(): Promise<number> {
  loadEnvFile(opt('env', '.env.local'))
  const { checkLineage } = await import('../../lib/registry/lineage')
  const { loadLineageRows } = await import('../../lib/registry/lineage-store')
  const { parseCsv } = await import('../../lib/registry/csv')
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  try {
    const rows = await loadLineageRows(db, opt('org', 'trijya'))
    const byId = new Map(rows.map((r) => [r.id, { ...r }]))
    const pack = opt('pack', '') ? parseCsv(fs.readFileSync(opt('pack', ''), 'utf8')) : []
    for (const p of pack) {
      if (!['accept', 'edit', 'unknown'].includes(p.decision ?? '') || !p.reviewer) continue
      const r = byId.get(p.docId!)
      if (!r) continue
      r.status = p.decision === 'unknown' ? 'unknown' : p.status || p.proposedStatus || r.status
      r.reviewStatus = 'approved'
      if (p.note) r.reviewNote = p.note
      if (p.validFrom) { r.validFrom = p.validFrom; r.validTo = p.validTo || null }
      const successor = p.successor || p.proposedSuccessor
      if (successor && byId.has(successor)) byId.get(successor)!.supersedesId = r.id
    }
    const errors = checkLineage([...byId.values()])
    console.log(`lineage consistency errors: ${errors.length}`)
    for (const e of errors) console.log(e)
    return errors.length ? 1 : 0
  } finally {
    await db.$disconnect()
  }
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`lineage-check: ${e.message.slice(0, 300)}`); process.exit(2) })
