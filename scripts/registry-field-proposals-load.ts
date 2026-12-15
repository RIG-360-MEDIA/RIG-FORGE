/**
 * Load metadata proposals (services/ingest/forge_ingest/metadata.py output)
 * into RagFieldValue (plan P2 ST2.03.01-02). SANDBOX ONLY: the database URL
 * must point at the dev_perm schema. Every row is stored as 'proposed'
 * whatever the file says; a row without a span is refused (the table's check
 * says the same). Safe to run again: one row per (document, field, source, value).
 *
 *   npx tsx scripts/registry-field-proposals-load.ts <proposals.jsonl> [--env .env.local] [--org trijya] [--dry]
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'

import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

interface Proposal { documentId: string; field: string; value: unknown; source: string; sourceSpan: unknown; confidence: number; extractedBy: string }

async function main(): Promise<number> {
  const file = argv.find((a) => a.endsWith('.jsonl'))
  if (!file) throw new Error('usage: registry-field-proposals-load.ts <proposals.jsonl>')
  loadEnvFile(opt('env', '.env.local'))
  const url = requireSandboxUrl(process.env.DIRECT_URL || process.env.DATABASE_URL)
  const { REVIEW_FIELDS, valueHash } = await import('../lib/registry/fields')
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Proposal)
  const bad = rows.filter((r) => !REVIEW_FIELDS[r.field] || !['rule', 'llm'].includes(r.source) || !r.sourceSpan)
  if (bad.length) throw new Error(`${bad.length} row(s) with an unknown field, source or no span; first: ${JSON.stringify(bad[0]).slice(0, 200)}`)
  if (argv.includes('--dry')) { console.log(JSON.stringify({ dry: true, rows: rows.length })); return 0 }
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: url })
  const org = opt('org', 'trijya')
  let inserted = 0
  try {
    for (const r of rows) {
      inserted += await db.$executeRawUnsafe(
        `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "sourceSpan", "confidence", "extractedBy", "reviewStatus")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9, $10, 'proposed') ON CONFLICT DO NOTHING`,
        randomUUID(), org, r.documentId, r.field, JSON.stringify(r.value), valueHash(r.value), r.source, JSON.stringify(r.sourceSpan),
        Math.min(1, Math.max(0, Number(r.confidence) || 0)), String(r.extractedBy ?? '').slice(0, 200),
      )
    }
  } finally {
    await db.$disconnect()
  }
  console.log(JSON.stringify({ rows: rows.length, inserted }))
  return 0
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`field-proposals-load: ${e.message.slice(0, 300)}`); process.exit(1) })
