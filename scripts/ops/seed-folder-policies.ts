/**
 * Seed the default NAS folder policies (gap A4, decision D-8;
 * lib/nas/default-folder-policies.ts).
 *
 *   npx tsx scripts/ops/seed-folder-policies.ts --env .env [--org trijya] [--apply]
 *
 * Without --apply it only reads and prints what it would add. With --apply,
 * one transaction: each missing default is inserted with a 'seed' history row.
 * Policies already present for a folder (same NAS, same path, any case) are
 * left alone, so an admin's later edit is never overwritten. Re-running adds
 * nothing.
 *
 * Checks that every user id a default names is an active user of the org.
 * Rollback: scripts/ops/seed-folder-policies.ts --rollback --apply deletes the
 * rows this seed created (createdBy = 'seed:D-8') that no admin has edited
 * since (version = 1), with a history row each.
 * Prints counts and folder names only, never connection strings.
 */
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

import { missingDefaults, trijyaDefaultPolicies } from '../../lib/nas/default-folder-policies'
import { validatePolicyInput } from '../../lib/nas/folder-policy'

const SEEDER = 'seed:D-8'
const argv = process.argv.slice(2)
const opt = (name: string, dflt: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env')
const org = opt('org', 'trijya')
const apply = argv.includes('--apply')
const rollback = argv.includes('--rollback')

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
    if (m) out[m[1]!] = m[2]!
  }
  return out
}

async function main(): Promise<void> {
  if (org !== 'trijya') throw new Error('Defaults exist only for org trijya')
  const env = readEnv(envFile)
  const url = env.DIRECT_URL || env.DATABASE_URL
  if (!url) throw new Error(`No DIRECT_URL or DATABASE_URL in ${envFile}`)
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    if (rollback) return await undo(db)
    const defaults = trijyaDefaultPolicies()
    for (const d of defaults) {
      const v = validatePolicyInput({ ...d }, ['SUPER_ADMIN', 'ADMIN', 'EMPLOYEE'])
      if (!v.ok) throw new Error(`Invalid default ${d.server} ${d.pathPrefix}: ${v.error}`)
    }
    const named = [...new Set(defaults.flatMap((d) => d.allowUserIds))]
    const users = await db.user.findMany({ where: { id: { in: named }, organizationId: org, isActive: true }, select: { id: true } })
    const missingUsers = named.filter((id) => !users.some((u) => u.id === id))
    if (missingUsers.length) throw new Error(`Not active users of ${org}: ${missingUsers.join(', ')}`)

    const existing = await db.nasFolderPolicy.findMany({ where: { organizationId: org }, select: { server: true, pathPrefix: true } })
    const todo = missingDefaults(existing, defaults)
    console.log(`org ${org}: ${existing.length} policies now, ${defaults.length} defaults, ${todo.length} to add`)
    for (const d of todo) console.log(`  + ${d.server} ${d.pathPrefix}  (${d.allowRoles.join('+')}${d.allowUserIds.length ? ` + ${d.allowUserIds.length} user(s)` : ''})`)
    if (!apply) {
      console.log('Dry run. Add --apply to write.')
      return
    }
    const rows = todo.map((d) => ({ id: randomUUID(), organizationId: org, ...d, isActive: true, createdBy: SEEDER, updatedBy: SEEDER }))
    await db.$transaction(async (tx) => {
      await tx.nasFolderPolicy.createMany({ data: rows })
      await tx.nasFolderPolicyHistory.createMany({
        data: rows.map((r, i) => ({ id: randomUUID(), organizationId: org, policyId: r.id, changedBy: SEEDER, change: { action: 'seed', after: { ...todo[i]! } } })),
      })
    }, { timeout: 60_000 })
    const after = await db.nasFolderPolicy.count({ where: { organizationId: org, isActive: true } })
    console.log(`Applied: ${todo.length} added; ${after} active policies. The app picks them up within 60 s.`)
  } finally {
    await db.$disconnect()
  }
}

async function undo(db: PrismaClient): Promise<void> {
  const rows = await db.nasFolderPolicy.findMany({ where: { organizationId: org, createdBy: SEEDER, version: 1 } })
  console.log(`org ${org}: ${rows.length} unedited seeded policies to delete`)
  if (!apply) {
    console.log('Dry run. Add --apply to delete.')
    return
  }
  await db.$transaction(async (tx) => {
    await tx.nasFolderPolicyHistory.createMany({
      data: rows.map((r) => ({ id: randomUUID(), organizationId: org, policyId: r.id, changedBy: SEEDER, change: { action: 'seed-rollback', before: JSON.parse(JSON.stringify(r)) } })),
    })
    await tx.nasFolderPolicy.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })
  }, { timeout: 60_000 })
  console.log(`Deleted ${rows.length}.`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
