/**
 * The lineage review pack (plan P2 ST2.02.01, AR2-03): one CSV row per
 * document with its current status, the proposed status and successor, the
 * evidence and where each proposal came from, conflicts flagged and rows
 * without evidence marked "needs reading". Read only on the registry.
 *
 *   npx tsx scripts/registry-review/lineage-pack.ts --out lineage-review.csv
 *        [--sandbox-corrections corrections.json[,more.json]]   apply-corrections format, 9 Dec sandbox
 *        [--pairs pairs.jsonl]       {"older": id, "newer": id, "evidence"?}: older superseded by newer
 *        [--first-pages pages.jsonl] {"docId", "pages": [...]}: supersession phrases in the text
 *        [--env .env.local] [--org trijya]
 *
 * Every family with two or more editions is in the pack (a row per member,
 * evidence or not), so the architect sees the whole family; the coverage
 * counts are printed (pack-coverage.txt). Page images per row: render with
 * scripts/eval/render_pages.py from the docId and page in the evidence.
 */
import fs from 'node:fs'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const jsonl = (file: string) => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as Record<string, unknown>)

async function main(): Promise<number> {
  loadEnvFile(opt('env', '.env.local'))
  const out = opt('out', '')
  if (!out) throw new Error('--out is required')
  const { lineageLinks, mergePack, supersessionPhrases } = await import('../../lib/registry/lineage')
  const { loadLineageRows } = await import('../../lib/registry/lineage-store')
  const { toCsv } = await import('../../lib/registry/csv')
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  try {
    const rows = await loadLineageRows(db, opt('org', 'trijya'))
    const current = new Map(rows.map((r) => [r.id, r]))
    const proposals: Array<{ docId: string; source: string; proposedStatus: string | null; proposedSuccessor: string | null; evidence: string }> = []
    for (const file of opt('sandbox-corrections', '').split(',').filter(Boolean)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { corrections: Array<{ id: string; set?: Record<string, unknown>; evidence?: Record<string, string>; note?: string }> }
      for (const c of data.corrections) {
        const status = typeof c.set?.status === 'string' ? c.set.status : null
        const successor = Object.entries(c.set ?? {}).find(([k]) => k === 'supersededBy')?.[1]
        proposals.push({ docId: c.id, source: 'sandbox-2026-12-09', proposedStatus: status, proposedSuccessor: typeof successor === 'string' ? successor : null,
          evidence: [c.evidence?.status, c.note].filter(Boolean).join(' ; ').slice(0, 1000) })
        if (typeof c.set?.supersedesId === 'string') {
          proposals.push({ docId: c.set.supersedesId, source: 'sandbox-2026-12-09', proposedStatus: 'superseded', proposedSuccessor: c.id, evidence: `superseded by ${c.id} (sandbox)` })
        }
      }
    }
    if (opt('pairs', '')) {
      for (const p of jsonl(opt('pairs', ''))) {
        proposals.push({ docId: String(p.older), source: 'older-pairs', proposedStatus: 'superseded', proposedSuccessor: String(p.newer), evidence: String(p.evidence ?? `older edition of ${p.newer}`) })
      }
    }
    if (opt('first-pages', '')) {
      for (const d of jsonl(opt('first-pages', ''))) {
        const pages = (d.pages as string[]) ?? []
        pages.forEach((text, i) => {
          for (const h of supersessionPhrases(text)) {
            proposals.push({ docId: String(d.docId), source: 'text', proposedStatus: h.kind === 'draft' ? 'draft' : null, proposedSuccessor: null, evidence: `p${i + 1} ${h.kind}: "${h.quote}"` })
          }
        })
      }
    }
    // Every member of a family with two or more editions gets a row, evidence or not.
    const inFamilies = new Set(lineageLinks(rows).map((l) => l.docId))
    for (const id of inFamilies) if (!proposals.some((p) => p.docId === id)) proposals.push({ docId: id, source: 'family', proposedStatus: null, proposedSuccessor: null, evidence: '' })
    const pack = mergePack(proposals, current)
    const columns = ['docId', 'fileName', 'familyId', 'workId', 'currentStatus', 'proposedStatus', 'proposedSuccessor', 'sources', 'evidence', 'conflict', 'needsReading',
      'decision', 'status', 'successor', 'validFrom', 'validTo', 'reviewer', 'reviewedAt', 'note']
    fs.writeFileSync(out, toCsv(pack as unknown as Array<Record<string, unknown>>, columns))
    const families = new Set(rows.filter((r) => inFamilies.has(r.id)).map((r) => r.familyId))
    const coverage = { rows: pack.length, familiesWithTwoOrMoreEditions: families.size, familyMembers: inFamilies.size,
      membersInPack: [...inFamilies].filter((id) => pack.some((p) => p.docId === id)).length, conflicts: pack.filter((p) => p.conflict).length,
      needsReading: pack.filter((p) => p.needsReading).length, notInRegistry: pack.filter((p) => !current.has(p.docId)).length }
    console.log(JSON.stringify(coverage))
    return coverage.membersInPack === coverage.familyMembers ? 0 : 1
  } finally {
    await db.$disconnect()
  }
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`lineage-pack: ${e.message.slice(0, 300)}`); process.exit(1) })
