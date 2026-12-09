/**
 * Apply reviewed CORRECTIONS to approved registry rows in the SANDBOX
 * (dev_perm): a decision found wrong after the first review (e.g. a document
 * that turned out to hold an older edition, or a city a regulation applies
 * to). Each correction names the row, the fields to set, the evidence and why.
 *
 *   npx tsx scripts/registry-review/apply-corrections.ts --file <corrections.json> [--env .env.local] [--org trijya] [--on YYYY-MM-DD] [--dry] [--quiet]
 *
 * File: { "corrections": [ { "id", "path", "fileName", "set": { field: value }, "evidence": { field: "quote" }, "note" } ] }
 *
 * Per row, in one transaction: the fields set, reviewNote extended with the
 * note, evidence.corrections appended (quotes, file, date), version + 1 (only
 * if the row is still at the version read), and one RagDocumentHistory row
 * with {field: [before, after]}. Re-appliable: a row already holding the
 * values is skipped. Only fields in FIELDS can be set; a link (familyId
 * excepted) must point at an approved row; duplicateOf (a path, or null to
 * remove a wrong copy link) is kept in evidence.review.duplicateOf. Refuses any database URL that is
 * not schema dev_perm; never writes Qdrant or the NAS. Prints counts and file
 * names only.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile, requireSandboxUrl } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const dry = argv.includes('--dry')
const quiet = argv.includes('--quiet')
const org = opt('org', 'trijya')
const REVIEWER = 'claude-for-owner'
/** The day the corrections were decided (YYYY-MM-DD), written with each one. */
const on = opt('on', new Date().toISOString().slice(0, 10))

export const FIELDS = [
  'title', 'jurisdictionState', 'jurisdictionCity', 'authority', 'docType', 'status', 'notificationNo', 'gazetteDate',
  'familyId', 'supersedesId', 'amendsId', 'year', 'effectiveFrom', 'dateSource', 'sha256', 'authoritativeLanguage',
  // Not a column: the path of the row this one is a same-content copy of (evidence.review.duplicateOf;
  // the payload's copyOf is built from it). null removes a wrong copy link.
  'duplicateOf',
] as const
type Field = (typeof FIELDS)[number]
const DATE_FIELDS = new Set<Field>(['effectiveFrom', 'gazetteDate'])
const STATUSES = new Set(['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown', 'model'])
const DATE_SOURCES = new Set(['title_page', 'gazette_ref', 'file_name_estimated', 'folder_estimated', 'manual'])

interface Correction {
  id: string; path: string; fileName: string; set: Partial<Record<Field, string | number | null>>; evidence: Record<string, string>; note: string
  /** A reviewed decision that changes no field (e.g. a status that stays unknown, with the reason): note, evidence and history only. */
  confirm?: boolean
}

const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? null : String(v).slice(0, 10))

/** Why a correction cannot be applied as written, or null. Pure (unit-tested). */
export function problemWith(c: Correction, approvedIds: Set<string>, approvedPaths: Set<string> = new Set()): string | null {
  if (!c.id || !c.path || !c.note?.trim()) return 'id, path and note are required'
  const keys = Object.keys(c.set ?? {})
  if (!keys.length && !c.confirm) return 'nothing to set'
  const bad = keys.find((k) => !(FIELDS as readonly string[]).includes(k))
  if (bad) return `field ${bad} cannot be corrected here`
  if (keys.some((k) => !c.evidence?.[k]?.trim())) return 'every field set needs an evidence quote'
  if (c.set.status !== undefined && !STATUSES.has(String(c.set.status))) return `status ${c.set.status} is not a registry status`
  for (const f of DATE_FIELDS) {
    const v = c.set[f]
    if (v !== undefined && v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return `${f} must be YYYY-MM-DD`
  }
  if (c.set.dateSource !== undefined && c.set.dateSource !== null && !DATE_SOURCES.has(String(c.set.dateSource))) return `dateSource ${c.set.dateSource} is not a date source`
  if (c.set.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(String(c.set.sha256))) return 'sha256 must be 64 lowercase hex characters'
  const dup = c.set.duplicateOf
  if (dup !== undefined && dup !== null) {
    if (dup === c.path) return 'duplicateOf points at itself'
    if (!approvedPaths.has(String(dup))) return 'duplicateOf names a path that is not an approved row'
  }
  for (const link of ['supersedesId', 'amendsId'] as const) {
    const t = c.set[link]
    if (t && !approvedIds.has(String(t))) return `${link} points at a row that is not approved`
    if (t === c.id) return `${link} points at itself`
  }
  return null
}

/** The row's same-content link (evidence.review.duplicateOf), or null. */
export function duplicateOfPath(evidence: unknown): string | null {
  const d = (evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
  return typeof d === 'string' && d ? d : null
}

/**
 * What a correction changes on a row: {field: [before, after]} for every field
 * that differs, the column data to write, and the evidence object with
 * review.duplicateOf set when that link changes. Pure (unit-tested).
 */
export function planChange(row: Record<string, unknown>, set: Correction['set']): { change: Record<string, [unknown, unknown]>; data: Record<string, unknown>; evidence: Record<string, unknown> } {
  const change: Record<string, [unknown, unknown]> = {}
  const data: Record<string, unknown> = {}
  let evidence = (row.evidence as Record<string, unknown> | null) ?? {}
  for (const [k, v] of Object.entries(set) as Array<[Field, string | number | null]>) {
    if (k === 'duplicateOf') {
      const before = duplicateOfPath(row.evidence)
      if (before === (v ?? null)) continue
      change[k] = [before, v ?? null]
      evidence = { ...evidence, review: { ...((evidence.review as Record<string, unknown> | undefined) ?? {}), duplicateOf: v ?? null } }
      continue
    }
    const before = DATE_FIELDS.has(k) ? day(row[k]) : (row[k] ?? null)
    if (before === (v ?? null)) continue
    change[k] = [before, v ?? null]
    data[k] = DATE_FIELDS.has(k) && v ? new Date(`${v}T00:00:00.000Z`) : v
  }
  return { change, data, evidence }
}

/** The review note with a new line added; an over-long note loses its oldest text, never the new line. */
export function withNote(before: string | null, line: string, max = 2000): string {
  const all = `${before ?? ''} | ${line}`
  return all.length <= max ? all : `... ${all.slice(all.length - max + 4)}`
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
  const counts = { corrections: corrections.length, updated: 0, confirmed: 0, unchanged: 0, refused: 0 }
  const refused: string[] = []
  await runWithOrg(org, async () => {
    const approvedRows = await prisma.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws', reviewStatus: 'approved' }, select: { id: true, path: true } })
    const approved = new Set(approvedRows.map((r) => r.id))
    const approvedPaths = new Set(approvedRows.map((r) => r.path))
    for (const c of corrections) {
      const r = await prisma.ragDocument.findFirst({ where: { organizationId: org, collection: 'bylaws', id: c.id } })
      const why = problemWith(c, approved, approvedPaths) ?? (!r ? 'row not found' : r.path !== c.path ? 'path changed' : r.reviewStatus !== 'approved' ? `reviewStatus ${r.reviewStatus}` : null)
      if (why || !r) { counts.refused++; refused.push(`${c.fileName}: ${why}`); continue }
      const { change, data, evidence } = planChange(r as unknown as Record<string, unknown>, c.set)
      const line = `${c.confirm && !Object.keys(change).length ? 'Reviewed' : 'Corrected'} ${on}: ${c.note}`
      if (!Object.keys(change).length && (!c.confirm || (r.reviewNote ?? '').includes(c.note))) { counts.unchanged++; continue }
      const kind = Object.keys(change).length ? 'updated' : 'confirmed'
      if (dry) { counts[kind]++; if (!quiet) console.log(`${c.fileName}: ${Object.keys(change).join(', ') || 'confirmed'}`); continue }
      const done = await prisma.$transaction(async (tx) => {
        const n = await tx.ragDocument.updateMany({
          where: { id: r.id, organizationId: org, version: r.version },
          data: {
            ...data,
            reviewedBy: REVIEWER, reviewedAt: new Date(),
            reviewNote: withNote(r.reviewNote, line),
            evidence: { ...evidence, corrections: [...((evidence.corrections as unknown[] | undefined) ?? []), { quotes: c.evidence, source, on, change }] } as never,
            version: { increment: 1 },
          },
        })
        if (n.count !== 1) return false
        await tx.ragDocumentHistory.create({ data: { organizationId: org, documentId: r.id, changedBy: REVIEWER, change: change as never, reason: `registry correction, ${source}: ${c.note}`.slice(0, 2000) } })
        return true
      })
      if (!done) { counts.refused++; refused.push(`${c.fileName}: changed by someone else since read (version ${r.version})`); continue }
      counts[kind]++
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
