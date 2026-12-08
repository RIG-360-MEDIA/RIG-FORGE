/**
 * Read-only: dump the registry rows for one review scope (bylaws collection)
 * with their first passages (chunkIndex 0-3) from the bylaws Qdrant
 * collection, to a JSON file for a human/Claude review.
 *
 *   npx tsx scripts/registry-review/dump-scope.ts --scope uttarakhand-central --out <file> [--env .env.local]
 *
 * Scopes: uttarakhand-central = jurisdictionState 'Uttarakhand' or NULL.
 * Sandbox only (schema dev_perm). Never prints credentials.
 */
import fs from 'node:fs'
import { loadEnvFile, requireSandboxUrl } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
loadEnvFile(opt('env', '.env.local'))
const org = opt('org', 'trijya')
const scope = opt('scope', 'uttarakhand-central')
const out = opt('out', '')

async function main() {
  requireSandboxUrl(process.env.DATABASE_URL)
  if (!out) throw new Error('--out is required')
  // states = every other state (not Uttarakhand, not NULL): the UP-and-states reviewer's scope.
  if (scope !== 'uttarakhand-central' && scope !== 'states') throw new Error(`unknown scope ${scope}`)
  const where = scope === 'states'
    ? { organizationId: org, collection: 'bylaws', AND: [{ jurisdictionState: { not: null } }, { jurisdictionState: { not: 'Uttarakhand' } }] }
    : { organizationId: org, collection: 'bylaws', OR: [{ jurisdictionState: 'Uttarakhand' }, { jurisdictionState: null }] }
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const { scriptQdrant, titlePages } = await import('../lib/qdrant-script')
  await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({
      where,
      orderBy: { path: 'asc' },
    })
    const pages = await titlePages(scriptQdrant(), process.env.QDRANT_BYLAWS_COLLECTION ?? '', org, 4)
    const docs = rows.map((r) => ({ ...r, head: pages.get(`${r.server}\u0000${r.path}`)?.text ?? null }))
    fs.writeFileSync(out, JSON.stringify(docs, null, 1))
    console.log(JSON.stringify({ rows: rows.length, withText: docs.filter((d) => d.head).length, reviewStatus: count(rows.map((r) => r.reviewStatus)) }))
  })
  await prisma.$disconnect()
}
const count = (xs: string[]) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {})

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300) : e); process.exit(1) })
