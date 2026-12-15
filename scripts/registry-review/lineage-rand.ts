/**
 * LINEAGE-RAND and LINEAGE-RAND-R (plan P2 ST2.02.00, AR2-03b): two disjoint
 * seeded random draws of lineage links from families NO gold or tranche item
 * touches. Runs inside the forge-holdout workflow (read-only registry access);
 * the seed comes from the environment (LINEAGE_SEED, a workflow secret) and is
 * never printed. Writes the two draws to --out (the workflow encrypts them)
 * and prints counts and SHA-256 hashes only, never ids.
 *
 *   LINEAGE_SEED=... npx tsx scripts/registry-review/lineage-rand.ts --gold gold-doc-ids.txt --out <dir> [--n 150] [--env .env.local] [--org trijya]
 *
 * gold-doc-ids.txt: one registry id per line, every document any of the 695
 * gold items or a tranche item touches (from the evidence file names).
 * Fewer than --n eligible links: all are used and the count is reported (RISK-53).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

async function main(): Promise<number> {
  loadEnvFile(opt('env', '.env.local'))
  const seed = process.env.LINEAGE_SEED?.trim()
  if (!seed) throw new Error('LINEAGE_SEED is not set')
  const goldFile = opt('gold', ''), out = opt('out', '')
  if (!goldFile || !out) throw new Error('--gold and --out are required')
  const gold = new Set(fs.readFileSync(goldFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
  const { drawLineageRand } = await import('../../lib/registry/lineage')
  const { loadLineageRows } = await import('../../lib/registry/lineage-store')
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  try {
    const rows = await loadLineageRows(db, opt('org', 'trijya'))
    const draw = drawLineageRand(rows, gold, seed, Number(opt('n', '150')))
    fs.mkdirSync(out, { recursive: true })
    const write = (name: string, data: unknown) => {
      const body = JSON.stringify(data, null, 1)
      fs.writeFileSync(path.join(out, name), body)
      return createHash('sha256').update(body).digest('hex')
    }
    const manifest = {
      eligibleLinks: draw.eligible, main: draw.main.length, reserve: draw.reserve.length, excludedFamilies: draw.excludedFamilies.length,
      goldDocIds: gold.size, sha256: { 'lineage-rand.json': write('lineage-rand.json', draw.main), 'lineage-rand-r.json': write('lineage-rand-r.json', draw.reserve),
        'excluded-families.json': write('excluded-families.json', draw.excludedFamilies) },
      seedSha256: createHash('sha256').update(seed).digest('hex'),
    }
    fs.writeFileSync(path.join(out, 'lineage-rand-manifest.json'), JSON.stringify(manifest, null, 2))
    console.log(JSON.stringify(manifest))
    return 0
  } finally {
    await db.$disconnect()
  }
}

main().then((c) => process.exit(c), (e: Error) => { console.error(`lineage-rand: ${e.message.slice(0, 300)}`); process.exit(1) })
