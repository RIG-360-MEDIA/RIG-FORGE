/**
 * Read-only check after a review: counts of the rows approved by a reviewer
 * (by status, dateSource) and each family as the answer code will see it
 * (lib/registry/payload.ts): newest first, latest in force, superseded, amended by.
 *
 *   npx tsx scripts/registry-review/verify-scope.ts --file <decisions.json> [--env .env.local]
 */
import fs from 'node:fs'
import { loadEnvFile, requireSandboxUrl } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
loadEnvFile(opt('env', '.env.local'))
const org = opt('org', 'trijya')

async function main() {
  requireSandboxUrl(process.env.DATABASE_URL)
  const file = JSON.parse(fs.readFileSync(opt('file', ''), 'utf8')) as { documents: Array<{ id: string }> }
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const { registryPayloads } = await import('../../lib/registry/payload')
  await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({ where: { organizationId: org, id: { in: file.documents.map((d) => d.id) } } })
    const tally = (k: (r: (typeof rows)[number]) => string) => rows.reduce<Record<string, number>>((a, r) => ({ ...a, [k(r)]: (a[k(r)] ?? 0) + 1 }), {})
    console.log(JSON.stringify({ rows: rows.length, reviewStatus: tally((r) => `${r.reviewStatus}/${r.reviewedBy}`), status: tally((r) => r.status), dateSource: tally((r) => r.dateSource ?? 'none'), state: tally((r) => r.jurisdictionState ?? 'national') }, null, 1))
    const p = registryPayloads(rows)
    const fams = new Map<string, typeof rows>()
    for (const r of rows) if (r.familyId) fams.set(r.familyId, [...(fams.get(r.familyId) ?? []), r])
    const key = (r: (typeof rows)[number]) => (r.effectiveFrom ? r.effectiveFrom.toISOString().slice(0, 10) : r.year ? String(r.year) : '-')
    for (const [f, m] of fams) {
      console.log(`\n${f}`)
      for (const r of m.sort((a, b) => key(b).localeCompare(key(a)))) {
        const v = p.get(r.id)!
        console.log(`  ${key(r)} ${r.status}${v.latestInFamily ? ' LATEST' : ''}${r.amendsId ? ' amends:' + rows.find((x) => x.id === r.amendsId)?.fileName : ''}${v.supersededByName ? ' supersededBy:' + v.supersededByName : ''}${v.amendedByNames.length ? ' amendedBy:' + v.amendedByNames.join(',') : ''}  ${r.fileName}`)
      }
    }
  })
  await prisma.$disconnect()
}
main().catch((e) => { console.error((e as Error).message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300)); process.exit(1) })
