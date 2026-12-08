/**
 * Apply reviewed CORRECTIONS to approved registry rows in the SANDBOX
 * (dev_perm): a decision found wrong after the first review (e.g. a document
 * that turned out to hold an older edition, or a city a regulation applies
 * to). Each correction names the row, the fields to set, the evidence and why.
 *
 *   npx tsx scripts/registry-review/apply-corrections.ts --file <corrections.json> [--env .env.local] [--org trijya] [--dry]
 *
 * File: { "corrections": [ { "id", "path", "fileName", "set": { field: value }, "evidence": { field: "quote" }, "note" } ] }
 *
 * Per row, in one transaction: the fields set, reviewNote extended with the
 * note, evidence.corrections appended (quotes, file, date), version + 1 (only
 * if the row is still at the version read), and one RagDocumentHistory row
 * with {field: [before, after]}. Re-appliable: a row already holding the
 * values is skipped. Only fields in FIELDS can be set; a link (familyId
 * excepted) must point at an approved row. Refuses any database URL that is
 * not schema dev_perm; never writes Qdrant or the NAS. Prints counts and file
 * names only.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile, requireSandboxUrl } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const dry = argv.includes('--dry')
const org = opt('org', 'trijya')
const REVIEWER = 'claude-for-owner'

export const FIELDS = ['jurisdictionState', 'jurisdictionCity', 'authority', 'docType', 'status', 'familyId', 'supersedesId', 'amendsId', 'year', 'effectiveFrom', 'dateSource'] as const
type Field = (typeof FIELDS)[number]
const DATE_FIELDS = new Set<Field>(['effectiveFrom'])
const STATUSES = new Set(['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown'])

interface Correction { id: string; path: string; fileName: string; set: Partial<Record<Field, string | number | null>>; evidence: Record<string, string>; note: string }

const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? null : String(v).slice(0, 10))

/** Why a correction cannot be applied as written, or null. Pure (unit-tested). */
export function problemWith(c: Correction, approvedIds: Set<string>): string | null {
  if (!c.id || !c.path || !c.note?.trim()) return 'id, path and note are required'
  const keys = Object.keys(c.set ?? {})
  if (!keys.length) return 'nothing to set'
  const bad = keys.find((k) => !(FIELDS as readonly string[]).includes(k))
  if (bad) return `field ${bad} cannot be corrected here`
  if (keys.some((k) => !c.evidence?.[k]?.trim())) return 'every field set needs an evidence quote'
  if (c.set.status !== undefined && !STATUSES.has(String(c.set.status))) return `status ${c.set.status} is not a registry status`
  for (const link of ['supersedesId', 'amendsId'] as const) {
    const t = c.set[link]
    if (t && !approvedIds.has(String(t))) return `${link} points at a row that is not approved`
    if (t === c.id) return `${link} points at itself`
  }
  return null
}

async function main() {
  loadEnvFile(opt('env', '.env.local'))
  requireSandboxUrl(process.env.DATABASE_URL)
  if (process.env.DIRECT_URL) requireSandboxUrl(process.env.DIRECT_URL)
  const fileArg = opt('file', '')
  const { corrections } = JSON.parse(fs.readFileSync(fileArg, 'utf8')) as { corrections: Correction[] }
  const source = path.basename(fileArg)
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const counts = { corrections: corrections.length, updated: 0, unchanged: 0, refused: 0 }
  const refused: string[] = []
  await runWithOrg(org, async () => {
    const approved = new Set((await prisma.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws', reviewStatus: 'approved' }, select: { id: true } })).map((r) => r.id))
    for (const c of corrections) {
      const r = await prisma.ragDocument.findFirst({ where: { organizationId: org, collection: 'bylaws', id: c.id } })
      const why = problemWith(c, approved) ?? (!r ? 'row not found' : r.path !== c.path ? 'path changed' : r.reviewStatus !== 'approved' ? `reviewStatus ${r.reviewStatus}` : null)
      if (why || !r) { counts.refused++; refused.push(`${c.fileName}: ${why}`); continue }
      const change: Record<string, [unknown, unknown]> = {}
      const data: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(c.set) as Array<[Field, string | number | null]>) {
        const before = DATE_FIELDS.has(k) ? day((r as Record<string, unknown>)[k]) : ((r as Record<string, unknown>)[k] ?? null)
        if (before === (v ?? null)) continue
        change[k] = [before, v ?? null]
        data[k] = DATE_FIELDS.has(k) && v ? new Date(`${v}T00:00:00.000Z`) : v
      }
      if (!Object.keys(change).length) { counts.unchanged++; continue }
      if (dry) { counts.updated++; console.log(`${c.fileName}: ${Object.keys(change).join(', ')}`); continue }
      const ev = (r.evidence as Record<string, unknown> | null) ?? {}
      const done = await prisma.$transaction(async (tx) => {
        const n = await tx.ragDocument.updateMany({
          where: { id: r.id, organizationId: org, version: r.version },
          data: {
            ...data,
            reviewedBy: REVIEWER, reviewedAt: new Date(),
            reviewNote: `${r.reviewNote ?? ''} | Corrected 8 Dec 2026: ${c.note}`.slice(0, 2000),
            evidence: { ...ev, corrections: [...((ev.corrections as unknown[] | undefined) ?? []), { quotes: c.evidence, source, on: '2026-12-08', change }] } as never,
            version: { increment: 1 },
          },
        })
        if (n.count !== 1) return false
        await tx.ragDocumentHistory.create({ data: { organizationId: org, documentId: r.id, changedBy: REVIEWER, change: change as never, reason: `registry correction, ${source}: ${c.note}`.slice(0, 2000) } })
        return true
      })
      if (!done) { counts.refused++; refused.push(`${c.fileName}: changed by someone else since read (version ${r.version})`); continue }
      counts.updated++
    }
  })
  console.log(JSON.stringify({ dry, ...counts }, null, 2))
  if (refused.length) console.log('Refused:\n' + refused.map((s) => `- ${s}`).join('\n'))
  await prisma.$disconnect()
  if (refused.length) process.exit(1)
}

if (process.argv[1] && path.basename(process.argv[1]).startsWith('apply-corrections')) {
  main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 400) : e); process.exit(1) })
}
