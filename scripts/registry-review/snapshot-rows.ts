/**
 * Read-only: every bylaws RagDocument row (all review states) of one org, as
 * JSON, from the database the env file names (sandbox or production). For a
 * before/after comparison of registry corrections. Never writes; never prints
 * connection strings.
 *
 *   npx tsx scripts/registry-review/snapshot-rows.ts --env <env file> --out <file.json> [--org trijya]
 */
import fs from 'node:fs'

import { PrismaClient } from '@prisma/client'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
    if (m) out[m[1]!] = m[2]!
  }
  return out
}

async function main() {
  const env = readEnv(opt('env', '.env.local'))
  const url = env.DIRECT_URL || env.DATABASE_URL
  const out = opt('out', '')
  if (!url || !out) throw new Error('--env with a database URL and --out are required')
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const rows = await db.ragDocument.findMany({ where: { organizationId: opt('org', 'trijya'), collection: 'bylaws' }, orderBy: { id: 'asc' } })
    fs.writeFileSync(out, JSON.stringify(rows, null, 1))
    console.log(JSON.stringify({ rows: rows.length, approved: rows.filter((r) => r.reviewStatus === 'approved').length }))
  } finally {
    await db.$disconnect()
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 400) : e); process.exit(1) })
