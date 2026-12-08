/**
 * Apply a reviewed registry decisions file (one object per document, every
 * decision with its evidence quotes) to the SANDBOX registry. Re-appliable:
 * a row already carrying the same decision is skipped.
 *
 *   npx tsx scripts/registry-review/apply-review.ts --file <decisions.json> --scope uttarakhand-central|states [--env .env.local] [--org trijya] [--dry]
 *
 * Scopes: uttarakhand-central = Uttarakhand or NULL state; states = every other state (UP first).
 * Two reviewers share this script: an approved row counts as this run's own only when its
 * evidence.review.source is this file's name, so one reviewer never overwrites the other's rows.
 *
 * Writes per document: the decided fields, reviewStatus 'approved',
 * reviewedBy / reviewedAt / reviewNote, evidence.review (the quotes),
 * version + 1 (optimistic: only if the row is still at the version read), and
 * one RagDocumentHistory row with {field: [before, after]} and the evidence.
 *
 * Guards: refuses any database URL that is not schema dev_perm; touches only
 * bylaws rows in the named scope (Uttarakhand or NULL state) that are still
 * 'proposed' or were approved by this same reviewer; never writes Qdrant or the NAS.
 * Prints counts and file names only, never credentials.
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadEnvFile, requireSandboxUrl } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const dry = argv.includes('--dry')
const org = opt('org', 'trijya')
const scope = opt('scope', '')
const REVIEWER = 'claude-for-owner'
loadEnvFile(opt('env', '.env.local'))

type Decision = {
  title: string; jurisdictionState: string | null; jurisdictionCity: string | null; authority: string | null
  docType: string; status: string; notificationNo: string | null; gazetteDate: string | null; effectiveFrom: string | null
  year: number | null; dateSource: string | null; familyId: string | null; supersedesId: string | null; amendsId: string | null
}
type Doc = { idx: number; id: string; path: string; fileName: string; decision: Decision; reviewNote: string; duplicateOfId: string | null; duplicateOfPath: string | null; evidence: Record<string, string> }

const FIELDS: Array<keyof Decision> = ['title', 'jurisdictionState', 'jurisdictionCity', 'authority', 'docType', 'status', 'notificationNo', 'gazetteDate', 'effectiveFrom', 'year', 'dateSource', 'familyId', 'supersedesId', 'amendsId']
const DATE_FIELDS = new Set(['gazetteDate', 'effectiveFrom'])
/** JSON with sorted keys: jsonb does not keep key order, so plain JSON.stringify would see a change on every re-run. */
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x))
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? null : String(v).slice(0, 10))

function inScope(state: string | null): boolean {
  if (scope === 'uttarakhand-central') return state === null || state === 'Uttarakhand'
  if (scope === 'states') return state !== null && state !== 'Uttarakhand'
  throw new Error(`unknown scope "${scope}"`)
}

async function main() {
  requireSandboxUrl(process.env.DATABASE_URL)
  if (process.env.DIRECT_URL) requireSandboxUrl(process.env.DIRECT_URL)
  const file = JSON.parse(fs.readFileSync(opt('file', ''), 'utf8')) as { documents: Doc[] }
  const source = path.basename(opt('file', ''))
  const docs = file.documents
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')

  const counts = { documents: docs.length, updated: 0, unchanged: 0, refused: 0, staleVersion: 0 }
  const refused: string[] = []
  await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws', id: { in: docs.map((d) => d.id) } } })
    const byId = new Map(rows.map((r) => [r.id, r]))
    const ids = new Set(docs.map((d) => d.id))
    for (const d of docs) {
      const r = byId.get(d.id)
      const ours = r?.reviewStatus === 'approved' && r?.reviewedBy === REVIEWER
        && ((r?.evidence as { review?: { source?: string } } | null)?.review?.source ?? null) === source
      const why = !r ? 'row not found'
        : r.path !== d.path ? 'path changed'
        : !(r.reviewStatus === 'proposed' || ours) ? `reviewStatus ${r.reviewStatus} by ${r.reviewedBy ?? '-'}`
        : !(inScope(r.jurisdictionState) || (ours && r.jurisdictionState === d.decision.jurisdictionState)) ? `state ${r.jurisdictionState} is outside the scope`
        : [d.decision.supersedesId, d.decision.amendsId].some((t) => t && !ids.has(t)) ? 'link target not in this file'
        : null
      if (why) { counts.refused++; refused.push(`${d.fileName}: ${why}`); continue }
      const row = r as NonNullable<typeof r>
      const change: Record<string, [unknown, unknown]> = {}
      for (const f of FIELDS) {
        const before = DATE_FIELDS.has(f) ? day((row as Record<string, unknown>)[f]) : ((row as Record<string, unknown>)[f] ?? null)
        const after = d.decision[f] ?? null
        if (before !== after) change[f] = [before, after]
      }
      if (row.reviewStatus !== 'approved') change.reviewStatus = [row.reviewStatus, 'approved']
      if (row.reviewedBy !== REVIEWER) change.reviewedBy = [row.reviewedBy, REVIEWER]
      if (row.reviewNote !== d.reviewNote) change.reviewNote = [row.reviewNote, d.reviewNote]
      const oldReview = (row.evidence as Record<string, unknown> | null)?.review ?? null
      const review = { quotes: d.evidence, duplicateOf: d.duplicateOfPath, source, reviewedOn: '2026-12-08' }
      if (stable(oldReview) !== stable(review)) change['evidence.review'] = [oldReview, review]
      if (!Object.keys(change).length) { counts.unchanged++; continue }
      if (dry) { counts.updated++; if (process.env.SHOW_CHANGES) console.log(d.fileName, Object.keys(change).join(',')); continue }
      const data: Record<string, unknown> = {}
      for (const f of FIELDS) {
        const v = d.decision[f] ?? null
        data[f] = DATE_FIELDS.has(f) && v ? new Date(`${v}T00:00:00.000Z`) : v
      }
      const n = await prisma.ragDocument.updateMany({
        where: { id: d.id, organizationId: org, version: row.version },
        data: {
          ...data,
          reviewStatus: 'approved', reviewedBy: REVIEWER, reviewedAt: new Date(), reviewNote: d.reviewNote,
          evidence: { ...((row.evidence as Record<string, unknown> | null) ?? {}), review } as never,
          version: { increment: 1 },
        },
      })
      if (n.count !== 1) { counts.staleVersion++; refused.push(`${d.fileName}: changed by someone else since read (version ${row.version})`); continue }
      await prisma.ragDocumentHistory.create({
        data: { organizationId: org, documentId: d.id, changedBy: REVIEWER, change: change as never, reason: `registry review, ${source}: ${d.reviewNote}`.slice(0, 2000) },
      })
      counts.updated++
    }
  })
  console.log(JSON.stringify({ dry, ...counts }, null, 2))
  if (refused.length) console.log('Refused:\n' + refused.map((s) => `- ${s}`).join('\n'))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 400) : e); process.exit(1) })
