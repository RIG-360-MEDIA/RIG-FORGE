/**
 * Load verified rule candidates (forge_ingest.rules_cli output) into the
 * rules database (gap D1, RC8).
 *
 *   npx tsx scripts/rules/load-rules.ts --env .env.local --rules a.jsonl,b.jsonl [--write] [--owner-approved-prod]
 *
 * Without --write: reads only, prints what it would do. With --write, one
 * transaction: for each document in the files, its earlier extractor rows that
 * no person has approved ('verified' or 'proposed') are deleted and the
 * verified candidates inserted as reviewStatus 'verified', source 'extractor',
 * with the document's registry status and version at load time. Rows a person
 * approved are never touched. A RuleHistory row per document records the load.
 * Production (schema public) also needs --owner-approved-prod.
 *
 * Refuses: a candidate that is not verified; a document not in the registry;
 * a value the database checks would refuse. Prints counts, never connection
 * strings.
 */
import fs from 'node:fs'

import { PrismaClient } from '@prisma/client'

import { candidateId, type Candidate } from '../../lib/rules/candidates'
import { schemaOf } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (n: string, d?: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const write = argv.includes('--write')

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
    if (m) out[m[1]!] = m[2]!
  }
  return out
}

const readJsonl = (p: string): Candidate[] => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Candidate)

interface Doc { id: string; status: string; version: number; reviewStatus: string; jurisdictionState: string | null; organizationId: string }

async function main(): Promise<void> {
  const url = readEnv(opt('env', '.env.local')!).DATABASE_URL
  if (!url) throw new Error('DATABASE_URL missing in the env file')
  const schema = schemaOf(url)
  if (!/^[a-z_]+$/.test(schema)) throw new Error('unexpected schema name')
  if (write && schema === 'public' && !argv.includes('--owner-approved-prod')) {
    throw new Error('production (schema public): add --owner-approved-prod after a backup and the owner OK')
  }
  const cands = (opt('rules') ?? '').split(',').filter(Boolean).flatMap(readJsonl)
  const verified = cands.filter((c) => c.verified)
  const docIds = [...new Set(verified.map((c) => c.document_id))]
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const docs = await db.$queryRawUnsafe<Doc[]>(
      `SELECT "id", "status", "version", "reviewStatus", "jurisdictionState", "organizationId" FROM "${schema}"."RagDocument" WHERE "id" = ANY($1)`, docIds)
    const byId = new Map(docs.map((d) => [d.id, d]))
    const missing = docIds.filter((id) => !byId.has(id))
    if (missing.length) throw new Error(`documents not in the registry: ${missing.join(', ')}`)
    const approved = new Set((await db.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT "id" FROM "${schema}"."Rule" WHERE "documentId" = ANY($1) AND "reviewStatus" = 'approved'`, docIds)).map((r) => r.id))
    const plan = docIds.map((id) => ({ doc: byId.get(id)!, rows: verified.filter((c) => c.document_id === id && !approved.has(candidateId(c))) }))
    for (const p of plan) console.log(`${p.doc.id} status=${p.doc.status} v${p.doc.version} state=${p.doc.jurisdictionState ?? '-'}: ${p.rows.length} verified rows`)
    console.log(JSON.stringify({ schema, candidates: cands.length, verified: verified.length, documents: docIds.length, write }))
    if (!write) return
    await db.$transaction(async (tx) => {
      for (const { doc, rows } of plan) {
        const del = await tx.$executeRawUnsafe(
          `DELETE FROM "${schema}"."Rule" WHERE "source" = 'extractor' AND "documentId" = $1 AND "reviewStatus" IN ('verified', 'proposed')`, doc.id)
        for (const c of rows) {
          await tx.$executeRawUnsafe(
            `INSERT INTO "${schema}"."Rule" ("id", "organizationId", "documentId", "parameter", "useType", "terrain", "plotAreaRange", "roadWidthRange",
               "otherConditions", "value", "valueText", "unitPrinted", "unitSi", "page", "originalText", "originalLanguage", "reviewStatus", "reviewedBy",
               "reviewedAt", "source", "subUse", "tableLabel", "clause", "printedValue", "verification", "docStatus", "docVersion")
             VALUES ($1, $2, $3, $4, $5, $6, $7::numrange, $8::numrange, $9::jsonb, $10, $11, $12, $13, $14, $15, NULL, 'verified', $16, now(),
               'extractor', $17, $18, $19, $20, $21::jsonb, $22, $23)`,
            candidateId(c), doc.organizationId, doc.id, c.parameter, c.use_type,
            c.conditions?.terrain === 'hills' ? 'hills' : null, c.plotAreaRange, c.roadWidthRange,
            JSON.stringify(c.conditions ?? {}), c.value, c.parameter === 'parking' ? c.value_text : null,
            c.unit_printed?.slice(0, 40) || null, c.unit_si, c.verified_page ?? c.page_start, c.original_text.slice(0, 4000),
            c.extractor, c.sub_use || null, c.table_label || null, c.clause || null, c.value_text,
            JSON.stringify({ method: c.verifier, page: c.verified_page, lines: c.verified_lines.slice(0, 500), extractor: c.extractor, tableId: c.table_id, row: c.row_index }),
            doc.status, doc.version,
          )
        }
        await tx.$executeRawUnsafe(
          `INSERT INTO "${schema}"."RuleHistory" ("id", "organizationId", "documentId", "action", "changedBy", "change") VALUES ($1, $2, $3, 'extract_load', 'rules-extractor', $4::jsonb)`,
          `rh-${doc.id}-${Date.now()}`, doc.organizationId, doc.id, JSON.stringify({ deleted: del, inserted: rows.length, docStatus: doc.status, docVersion: doc.version }))
        console.log(`${doc.id}: deleted ${del}, inserted ${rows.length}`)
      }
    }, { timeout: 600_000 })
  } finally {
    await db.$disconnect()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
