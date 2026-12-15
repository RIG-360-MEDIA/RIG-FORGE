// Bulk-approval reset (plan P2 ST2.03.03 c): every filter field of the v1
// registry becomes a 'legacy' field value; it is approved only when a person
// reviewed that document by hand (an edit of the field, or a one-by-one
// accept). Bulk accepts and machine or AI reviewers do not count. The
// RagDocument rows themselves are not changed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)

function statements(sql: string): string[] {
  const out: string[] = []
  let buf: string[] = []
  let inDollar = false
  for (const line of sql.split(/\r?\n/)) {
    if (!inDollar && /^\s*--/.test(line)) continue
    buf.push(line)
    if (((line.match(/\$\$/g) ?? []).length) % 2 === 1) inDollar = !inDollar
    if (!inDollar && /;\s*$/.test(line)) { const s = buf.join('\n').trim(); if (s) out.push(s); buf = [] }
  }
  return out
}
const runFile = async (db: PrismaClient, file: string) => {
  const stmts = statements(readFileSync(join('prisma', 'manual', file), 'utf8'))
  await db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s) })
}

test('approved reset: only hand-reviewed fields stay approved; re-runnable; revert clears it', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-reset-${Date.now()}`
  const d = (id: string) => `${org}-${id}`
  try {
    for (const id of ['bulk', 'hand', 'ai', 'edit']) {
      await db.$executeRawUnsafe(
        `INSERT INTO "RagDocument" ("id", "organizationId", "collection", "server", "path", "fileName", "jurisdictionState", "docType", "status", "reviewStatus", "reviewedBy")
         VALUES ($1, $2, 'bylaws', 'WD', $3, 'x.pdf', 'Uttarakhand', 'bylaw', 'notified', 'approved', 'someone')`, d(id), org, `/${id}.pdf`)
    }
    const hist = (doc: string, by: string, change: object, reason: string) => db.$executeRawUnsafe(
      `INSERT INTO "RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason") VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      `${doc}-h-${Math.random()}`, org, doc, by, JSON.stringify(change), reason)
    await hist(d('bulk'), 'user-1', { reviewStatus: ['proposed', 'approved'] }, 'bulk accept')
    await hist(d('hand'), 'user-1', { reviewStatus: ['proposed', 'approved'] }, 'accept in registry review')
    await hist(d('ai'), 'claude-for-owner', { reviewStatus: ['proposed', 'approved'], jurisdictionState: [null, 'Uttarakhand'] }, 'registry review, file.json: ok')
    await hist(d('edit'), 'user-2', { jurisdictionState: ['Uttar Pradesh', 'Uttarakhand'] }, 'edit in registry review')

    await runFile(db, '2026-12-15-rag-approved-reset.sql')
    await runFile(db, '2026-12-15-rag-approved-reset.sql')
    const rows = await db.$queryRawUnsafe<Array<{ doc: string; field: string; reviewStatus: string; reviewedBy: string | null }>>(
      `SELECT "documentId" AS doc, "field", "reviewStatus", "reviewedBy" FROM "RagFieldValue" WHERE "organizationId" = $1 AND "source" = 'legacy' ORDER BY 1, 2`, org)
    const st = (doc: string, field: string) => rows.find((r) => r.doc === d(doc) && r.field === field)?.reviewStatus
    assert.equal(rows.length, 4 * 3, 'state, docType and status per document, once (re-run adds nothing)')
    assert.equal(st('bulk', 'jurisdictionState'), 'proposed', 'a bulk accept is not a review')
    assert.equal(st('ai', 'jurisdictionState'), 'proposed', 'an AI reviewer is not a person')
    assert.equal(st('hand', 'jurisdictionState'), 'approved')
    assert.equal(st('hand', 'status'), 'approved', 'a one-by-one accept reviewed the whole row')
    assert.equal(st('edit', 'jurisdictionState'), 'approved', 'a person edited this field')
    assert.equal(st('edit', 'status'), 'proposed', 'but not the others')
    assert.ok(rows.filter((r) => r.reviewStatus === 'approved').every((r) => r.reviewedBy && r.reviewedBy.startsWith('user-')))
    const docs = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagDocument" WHERE "organizationId" = $1 AND "reviewStatus" = 'approved'`, org)
    assert.equal(docs[0]!.n, 4, 'RagDocument rows unchanged')

    await runFile(db, join('revert', '2026-12-15-rag-approved-reset.revert.sql'))
    const left = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagFieldValue" WHERE "organizationId" = $1 AND "source" = 'legacy'`, org)
    assert.equal(left[0]!.n, 0)
  } finally {
    await db.$executeRawUnsafe(`DELETE FROM "RagFieldValue" WHERE "organizationId" = $1`, org)
    await db.$executeRawUnsafe(`ALTER TABLE "RagDocumentHistory" DISABLE TRIGGER "RagDocumentHistory_append_only"`)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocumentHistory" WHERE "organizationId" = $1`, org)
    await db.$executeRawUnsafe(`ALTER TABLE "RagDocumentHistory" ENABLE TRIGGER "RagDocumentHistory_append_only"`)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocument" WHERE "organizationId" = $1`, org)
    await db.$disconnect()
  }
})
