/**
 * Which bylaws documents still have no date (client brief step 1: "a report
 * lists those still unknown"), and which have only an estimate from a file
 * or folder name. Read-only.
 *
 *   npx tsx scripts/registry-date-report.ts [--env .env.local] [--org trijya] [--out report.md]
 *
 * Prints a markdown report (counts by date source, then every document with
 * no date, then every estimated one); --out also writes it to a file.
 */
import fs from 'node:fs'

import { loadEnvFile } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const outFile = argv.includes('--out') ? opt('out', '') : ''
loadEnvFile(opt('env', '.env.local'))

async function main() {
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const rows = await runWithOrg(org, () => prisma.ragDocument.findMany({
    where: { organizationId: org, collection: 'bylaws' },
    select: { path: true, fileName: true, jurisdictionState: true, docType: true, status: true, effectiveFrom: true, year: true, dateSource: true, reviewStatus: true },
    orderBy: [{ jurisdictionState: 'asc' }, { path: 'asc' }],
  }))
  const bySource = new Map<string, number>()
  for (const r of rows) bySource.set(r.dateSource ?? 'none', (bySource.get(r.dateSource ?? 'none') ?? 0) + 1)
  const none = rows.filter((r) => !r.effectiveFrom && !r.year)
  const estimated = rows.filter((r) => r.dateSource === 'file_name_estimated' || r.dateSource === 'folder_estimated')
  const yearOnly = rows.filter((r) => !r.effectiveFrom && r.year && r.dateSource === 'title_page')
  const line = (r: (typeof rows)[number]) =>
    `| ${r.jurisdictionState ?? 'national'} | ${r.fileName.replace(/\|/g, '/')} | ${r.docType} | ${r.effectiveFrom?.toISOString().slice(0, 10) ?? r.year ?? '-'} | ${r.dateSource ?? '-'} | ${r.reviewStatus} |`
  const head = '| State | Document | Type | Date | Source | Review |\n|---|---|---|---|---|---|'
  const md = [
    `# Bylaws document dates (${new Date().toISOString().slice(0, 10)}, ${rows.length} documents)`,
    '',
    '| Date source | Documents |', '|---|---|',
    ...[...bySource].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    `## No date at all (${none.length}): a person sets one (dateSource manual)`, '', head, ...none.map(line),
    '',
    `## Estimated from a file or folder name (${estimated.length}): check against the title page`, '', head, ...estimated.map(line),
    '',
    `## Year only, printed on the title page (${yearOnly.length}): a full date is better`, '', head, ...yearOnly.map(line),
  ].join('\n')
  console.log(md)
  if (outFile) fs.writeFileSync(outFile, md + '\n')
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300) : e); process.exit(1) })
