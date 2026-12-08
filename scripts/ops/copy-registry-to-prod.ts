/**
 * Copy the REVIEWED bylaws registry from the sandbox to production (client
 * brief step 3; plan S1.4): every APPROVED RagDocument row of the bylaws
 * collection in the sandbox (schema dev_perm), with its RagDocumentHistory
 * rows, into production (schema public), with the same ids.
 *
 *   npx tsx scripts/ops/copy-registry-to-prod.ts --from .env.local --to .env [--org trijya] [--owner-approved-prod]
 *
 * Without --owner-approved-prod it only reads both sides and prints what it
 * would do. With it, one transaction (10-minute timeout): rows missing in
 * production are inserted, rows that differ are updated, history rows are
 * inserted once (by id). Re-running changes nothing.
 *
 * Refuses: a source that is not schema dev_perm; a target that is not schema
 * public; any source row that is not approved or not bylaws (the query takes
 * only those); a link (supersedesId, amendsId, inheritsFromId) to a row not
 * copied; a production row at the same (org, collection, server, path) with a
 * different id. Writes nothing but RagDocument and RagDocumentHistory.
 * Prints counts only, never connection strings or document text.
 */
import fs from 'node:fs'

import { Prisma, PrismaClient, type RagDocument, type RagDocumentHistory } from '@prisma/client'

import { schemaOf } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const write = argv.includes('--owner-approved-prod')

/** KEY=value lines of an env file, without touching process.env. */
function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
    if (m) out[m[1]!] = m[2]!
  }
  return out
}

/** Why the copy must not run, or null. Pure (unit-tested). */
export function copyProblems(source: RagDocument[], targetSamePathOtherId: string[], fromSchema: string, toSchema: string): string[] {
  const out: string[] = []
  if (fromSchema !== 'dev_perm') out.push(`source schema is "${fromSchema}", not the sandbox dev_perm`)
  if (toSchema !== 'public') out.push(`target schema is "${toSchema}", not production public`)
  const ids = new Set(source.map((r) => r.id))
  for (const r of source) {
    if (r.reviewStatus !== 'approved' || r.collection !== 'bylaws') out.push(`${r.fileName}: not an approved bylaws row`)
    for (const link of ['supersedesId', 'amendsId', 'inheritsFromId'] as const) {
      if (r[link] && !ids.has(r[link]!)) out.push(`${r.fileName}: ${link} points at a row not copied`)
    }
  }
  if (targetSamePathOtherId.length) out.push(`${targetSamePathOtherId.length} production row(s) hold the same document under another id`)
  return out
}

const json = (v: Prisma.JsonValue | null) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue))
const docData = (r: RagDocument) => ({ ...r, evidence: json(r.evidence) })
const histData = (h: RagDocumentHistory) => ({ ...h, change: h.change as Prisma.InputJsonValue })
/** Rows equal for copying purposes (updatedAt is set by the database on write). */
const same = (a: RagDocument, b: RagDocument) => JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 })

async function main() {
  const from = readEnv(opt('from', '.env.local')), to = readEnv(opt('to', '.env'))
  const fromUrl = from.DIRECT_URL || from.DATABASE_URL, toUrl = to.DIRECT_URL || to.DATABASE_URL
  if (!fromUrl || !toUrl) throw new Error('both env files need DIRECT_URL or DATABASE_URL')
  const src = new PrismaClient({ datasourceUrl: fromUrl })
  const dst = new PrismaClient({ datasourceUrl: toUrl })
  try {
    const rows = await src.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws', reviewStatus: 'approved' }, orderBy: { id: 'asc' } })
    const history = await src.ragDocumentHistory.findMany({ where: { organizationId: org, documentId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'asc' } })
    const existing = await dst.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws' } })
    const byId = new Map(existing.map((r) => [r.id, r]))
    const byPath = new Map(existing.map((r) => [`${r.server}\u0000${r.path}`, r.id]))
    const clash = rows.filter((r) => { const id = byPath.get(`${r.server}\u0000${r.path}`); return id !== undefined && id !== r.id }).map((r) => r.fileName)
    const problems = copyProblems(rows, clash, schemaOf(fromUrl), schemaOf(toUrl))
    const haveHistory = new Set((await dst.ragDocumentHistory.findMany({ where: { id: { in: history.map((h) => h.id) } }, select: { id: true } })).map((h) => h.id))
    const plan = {
      write, source: { approvedRows: rows.length, historyRows: history.length },
      production: { rowsBefore: existing.length, insert: rows.filter((r) => !byId.has(r.id)).length, update: rows.filter((r) => byId.has(r.id) && !same(byId.get(r.id)!, r)).length, unchanged: rows.filter((r) => byId.has(r.id) && same(byId.get(r.id)!, r)).length, historyInsert: history.filter((h) => !haveHistory.has(h.id)).length },
      problems,
    }
    console.log(JSON.stringify(plan, null, 2))
    if (problems.length) { process.exitCode = 1; return }
    if (!write) { console.log('dry run: nothing written (add --owner-approved-prod to copy)'); return }

    await dst.$transaction(async (tx) => {
      const missing = rows.filter((r) => !byId.has(r.id))
      if (missing.length) await tx.ragDocument.createMany({ data: missing.map(docData) })
      for (const r of rows.filter((x) => byId.has(x.id) && !same(byId.get(x.id)!, x))) {
        await tx.ragDocument.update({ where: { id: r.id }, data: docData(r) })
      }
      const newHistory = history.filter((h) => !haveHistory.has(h.id))
      if (newHistory.length) await tx.ragDocumentHistory.createMany({ data: newHistory.map(histData), skipDuplicates: true })
    }, { timeout: 600_000, maxWait: 60_000 })

    const after = await dst.ragDocument.count({ where: { organizationId: org, collection: 'bylaws', reviewStatus: 'approved', id: { in: rows.map((r) => r.id) } } })
    const histAfter = await dst.ragDocumentHistory.count({ where: { id: { in: history.map((h) => h.id) } } })
    console.log(JSON.stringify({ copied: true, approvedRowsInProduction: after, historyRowsInProduction: histAfter, ok: after === rows.length && histAfter === history.length }, null, 2))
    if (after !== rows.length || histAfter !== history.length) process.exitCode = 1
  } finally {
    await src.$disconnect()
    await dst.$disconnect()
  }
}

if (process.argv[1] && /copy-registry-to-prod/.test(process.argv[1])) {
  main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 400) : e); process.exit(1) })
}
