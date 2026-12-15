/**
 * Load copy clusters (services/ingest/forge_ingest/near_dup.py clusters.jsonl)
 * into RagCopyCluster (plan P2 ST2.05.01, AR2-08). SANDBOX ONLY: the
 * database URL must point at the dev_perm schema; production rows come
 * through the owner's apply. Upserts by cluster id (safe to run again); a
 * near cluster is written as a proposal and never as confirmed.
 *
 *   npx tsx scripts/registry-copy-clusters-load.ts <clusters.jsonl> --collection <name> [--env .env.local] [--org trijya] [--dry]
 */
import fs from 'node:fs'

import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

interface Cluster {
  id: string; method: 'exact' | 'minhash'; textHash: string | null; members: Array<{ docId: string; chunkIndex: number }>
  docIds: string[]; states: string[]; jaccard: number | null; status: string; confirmedBy: string | null; note?: string
}

async function main(): Promise<number> {
  const file = argv.find((a) => a.endsWith('.jsonl'))
  const collection = opt('collection', '')
  if (!file || !collection) throw new Error('usage: registry-copy-clusters-load.ts <clusters.jsonl> --collection <name>')
  loadEnvFile(opt('env', '.env.local'))
  const url = requireSandboxUrl(process.env.DIRECT_URL || process.env.DATABASE_URL)
  const clusters = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Cluster)
  for (const c of clusters) {
    if (c.method === 'minhash' && c.status === 'confirmed') throw new Error(`${c.id}: a near cluster cannot arrive confirmed`)
  }
  if (argv.includes('--dry')) { console.log(JSON.stringify({ dry: true, clusters: clusters.length })); return 0 }
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: url })
  const org = opt('org', 'trijya')
  try {
    for (const c of clusters) {
      const confirmed = c.status === 'confirmed'
      await db.$executeRawUnsafe(
        `INSERT INTO "RagCopyCluster" ("id", "organizationId", "collection", "method", "textHash", "members", "docIds", "states", "jaccard", "status", "note", "confirmedBy", "confirmedAt")
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::text[], $8::text[], $9, $10, $11, $12, CASE WHEN $13::boolean THEN now() END)
         ON CONFLICT ("id") DO UPDATE SET "members" = EXCLUDED."members", "docIds" = EXCLUDED."docIds", "states" = EXCLUDED."states",
           "jaccard" = EXCLUDED."jaccard", "updatedAt" = now()`,
        c.id, org, collection, c.method, c.textHash, JSON.stringify(c.members), c.docIds, c.states, c.jaccard, c.status, c.note ?? null,
        confirmed ? c.confirmedBy : null, confirmed,
      )
    }
  } finally {
    await db.$disconnect()
  }
  console.log(JSON.stringify({ loaded: clusters.length }))
  return 0
}

main().then((code) => process.exit(code), (e: Error) => { console.error(`copy-clusters-load: ${e.message.slice(0, 300)}`); process.exit(1) })
