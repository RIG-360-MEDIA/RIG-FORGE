/**
 * Gold-set items for approved watcher versions (bylaws freshness, step 5).
 * Every approved row the source watcher found (evidence.watch) that
 * supersedes or amends an older document adds its version questions
 * (lib/registry/watch-gold.ts) to the test set, once each.
 *
 *   npx tsx scripts/registry-watch-gold.ts --env .env --out D:/dev/_output/rig-forge/2026-12-09/testset/accepted/watch-versions.jsonl [--org trijya] [--dry]
 *
 * Reads the registry only. Appends to --out (creates it); an item already in
 * the file (same id) is not written again. Prints counts, never document text.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const out = opt('out', '')
const dry = argv.includes('--dry')

async function main() {
  if (!out) throw new Error('--out <file> is required')
  loadEnvFile(opt('env', '.env.local'))
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const { goldItemsFor, newLines } = await import('../lib/registry/watch-gold')

  const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
  const pick = { id: true, fileName: true, title: true, jurisdictionState: true, authority: true, docType: true, effectiveFrom: true, year: true, notificationNo: true } as const
  const items = await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({
      where: { collection: 'bylaws', reviewStatus: 'approved', OR: [{ supersedesId: { not: null } }, { amendsId: { not: null } }] },
      select: { ...pick, supersedesId: true, amendsId: true, reviewedAt: true, evidence: true },
    })
    const all = []
    for (const r of rows) {
      // Only rows the watcher found (evidence.watch): the rest of the registry has its own test items.
      if (!(r.evidence as Record<string, unknown> | null)?.watch) continue
      const oldId = r.supersedesId ?? r.amendsId!
      const old = await prisma.ragDocument.findFirst({ where: { id: oldId }, select: pick })
      if (!old) continue
      const today = iso(r.reviewedAt ?? new Date())!
      all.push(...goldItemsFor({ ...r, effectiveFrom: iso(r.effectiveFrom) }, { ...old, effectiveFrom: iso(old.effectiveFrom) }, r.supersedesId ? 'supersedes' : 'amends', today))
    }
    return all
  })
  const existing = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''
  const lines = newLines(existing, items)
  console.log(`approved watcher versions -> ${items.length} items, ${lines.length} new`)
  if (!dry && lines.length) {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.appendFileSync(out, (existing && !existing.endsWith('\n') ? '\n' : '') + lines.join('\n') + '\n')
    console.log(`appended to ${out}`)
  }
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
