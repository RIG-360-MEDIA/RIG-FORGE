/**
 * READ-ONLY dry run: which registry documents are byte-identical, which one
 * should be canonical, and which copyOf links are wrong. Writes only the two
 * output files you name; never touches Postgres, Qdrant or the registry.
 *
 *   npx tsx scripts/registry-dedupe-plan.ts --registry <export.json> --hashes <hashes.json> --out-json <plan.json> [--out-md <plan.md>] [--effective-copyof <payloads.json>]
 *
 * --registry  JSON array of registry rows (a RagDocument export: id, server, path, fileName, status,
 *             docType, jurisdictionState, year, familyId, title, evidence.review.duplicateOf).
 * --hashes    JSON object docId -> sha256 string, or docId -> { sha: string } (the audit's cache_hashes.json).
 * --effective-copyof  optional payload export (docId, copyOf): the links search actually uses in production
 *             (collapsed to one head per copy group) replace evidence.review.duplicateOf as the links checked.
 * Applying the plan is a separate step that needs the owner's approval; this script has no apply mode.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { buildDedupePlan, planToMarkdown, type PlanRow } from '../lib/registry/dedupe-plan'

const argv = process.argv.slice(2)
const opt = (name: string): string | undefined => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined)
const need = (name: string): string => {
  const v = opt(name)
  if (!v) { console.error(`missing --${name}`); process.exit(2) }
  return v
}

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch (e) { console.error(`cannot read ${path}: ${(e as Error).message}`); process.exit(2) }
}

function toPlanRow(r: Record<string, unknown>): PlanRow {
  const d = (r.evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : null)
  if (typeof r.id !== 'string' || typeof r.path !== 'string') throw new Error('registry row without id/path')
  return {
    id: r.id, server: s('server') ?? '', path: r.path, fileName: s('fileName') ?? r.path.split('/').pop()!, status: s('status') ?? 'unknown',
    docType: s('docType'), jurisdictionState: s('jurisdictionState'), year: typeof r.year === 'number' ? r.year : null,
    familyId: s('familyId'), title: s('title'), duplicateOfPath: typeof d === 'string' ? d : null,
  }
}

function main() {
  const regRaw = readJson(need('registry'))
  if (!Array.isArray(regRaw)) { console.error('--registry must be a JSON array'); process.exit(2) }
  const hashRaw = readJson(need('hashes')) as Record<string, unknown>
  const hashes: Record<string, string> = {}
  for (const [id, v] of Object.entries(hashRaw)) {
    const h = typeof v === 'string' ? v : (v as { sha?: unknown } | null)?.sha
    if (typeof h === 'string' && /^[0-9a-f]{64}$/i.test(h)) hashes[id] = h.toLowerCase()
  }
  let rows = regRaw.map((r) => toPlanRow(r as Record<string, unknown>))
  if (opt('effective-copyof')) {
    const pay = readJson(opt('effective-copyof')!)
    if (!Array.isArray(pay)) { console.error('--effective-copyof must be a JSON array'); process.exit(2) }
    const pathById = new Map(rows.map((r) => [r.id, r.path]))
    const copyOf = new Map<string, string>()
    for (const p of pay as Array<{ docId?: string; copyOf?: string | null }>) {
      if (p.docId && p.copyOf) copyOf.set(p.docId, pathById.get(p.copyOf) ?? `(unknown id ${p.copyOf})`)
    }
    rows = rows.map((r) => ({ ...r, duplicateOfPath: copyOf.get(r.id) ?? null }))
  }
  const plan = buildDedupePlan(rows, hashes)
  writeFileSync(need('out-json'), JSON.stringify(plan, null, 2))
  const md = planToMarkdown(plan)
  if (opt('out-md')) writeFileSync(opt('out-md')!, md)
  console.log(JSON.stringify({ applied: plan.applied, ...plan.summary }, null, 2))
}

main()
