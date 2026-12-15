// Field review against a real database (plan P2 ST2.03.03): optimistic lock
// (two approvals of one proposal: the second gets 409), every change writes
// a history row, one approved value per field, an edit is a person's value.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'

test('field review: 409 on a stale version, history, one approved value, edits', { skip }, async () => {
  const { changeField } = await import('../../lib/registry/field-store')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-fr-${Date.now()}`
  const doc = `${org}-d`
  try {
    await db.$executeRawUnsafe(`INSERT INTO "RagDocument" ("id", "organizationId", "collection", "server", "path", "fileName") VALUES ($1, $2, 'bylaws', 'WD', '/x.pdf', 'x.pdf')`, doc, org)
    for (const [id, value, hash] of [['p1', 'Uttarakhand', 'h1'], ['p2', 'Uttar Pradesh', 'h2']] as const) {
      await db.$executeRawUnsafe(
        `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "sourceSpan", "confidence")
         VALUES ($1, $2, $3, 'jurisdictionState', to_jsonb($4::text), $5, 'rule', '{"page":1,"start":0,"end":5,"quote":"x"}', 0.9)`,
        `${org}-${id}`, org, doc, value, hash)
    }
    const run = <T>(fn: () => Promise<T>) => runWithOrg(org, fn)
    const [a, b] = await Promise.all([
      run(() => changeField({ id: `${org}-p1`, version: 1, action: 'accept', userId: 'u1', reason: null })),
      run(() => changeField({ id: `${org}-p1`, version: 1, action: 'accept', userId: 'u2', reason: null })),
    ])
    assert.deepEqual([a.ok, b.ok].sort(), [false, true])
    const lost = a.ok ? b : a
    assert.equal(lost.ok ? 0 : lost.status, 409)

    // Accepting the other proposal sends the first back to proposed: one approved value per field.
    const c = await run(() => changeField({ id: `${org}-p2`, version: 1, action: 'accept', userId: 'u1', reason: null }))
    assert.equal(c.ok, true)
    const rows = await db.$queryRawUnsafe<Array<{ id: string; reviewStatus: string; reviewedBy: string | null }>>(
      `SELECT "id", "reviewStatus", "reviewedBy" FROM "RagFieldValue" WHERE "documentId" = $1 ORDER BY "id"`, doc)
    assert.deepEqual(rows.map((r) => [r.id.slice(org.length + 1), r.reviewStatus]), [['p1', 'proposed'], ['p2', 'approved']])

    // Reject needs a reason.
    const r0 = await run(() => changeField({ id: `${org}-p1`, version: 3, action: 'reject', userId: 'u1', reason: null }))
    assert.equal(r0.ok === false && r0.status, 400)

    // An edit stores the person's value as an approved manual value and rejects the proposal it replaced.
    const e = await run(() => changeField({ id: `${org}-p1`, version: 3, action: 'edit', value: 'Himachal Pradesh', userId: 'u3', reason: 'title page says HP' }))
    assert.equal(e.ok, true, e.ok ? '' : e.error)
    const after = await db.$queryRawUnsafe<Array<{ source: string; value: unknown; reviewStatus: string; reviewedBy: string | null }>>(
      `SELECT "source", "value", "reviewStatus", "reviewedBy" FROM "RagFieldValue" WHERE "documentId" = $1 AND "reviewStatus" = 'approved'`, doc)
    assert.deepEqual(after.map((x) => ({ ...x })), [{ source: 'manual', value: 'Himachal Pradesh', reviewStatus: 'approved', reviewedBy: 'u3' }])

    // Every change is in the history, with who did it.
    const hist = await db.$queryRawUnsafe<Array<{ changedBy: string }>>(`SELECT "changedBy" FROM "RagDocumentHistory" WHERE "documentId" = $1`, doc)
    assert.ok(hist.length >= 3)
    assert.ok(hist.every((h) => h.changedBy))
    // The document row itself is not changed by a field review.
    const d = await db.$queryRawUnsafe<Array<{ jurisdictionState: string | null; version: number }>>(`SELECT "jurisdictionState", "version" FROM "RagDocument" WHERE "id" = $1`, doc)
    assert.deepEqual({ ...d[0] }, { jurisdictionState: null, version: 1 })
  } finally {
    await db.$executeRawUnsafe(`DELETE FROM "RagFieldValue" WHERE "organizationId" = $1`, org)
    await db.$executeRawUnsafe(`ALTER TABLE "RagDocumentHistory" DISABLE TRIGGER "RagDocumentHistory_append_only"`)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocumentHistory" WHERE "organizationId" = $1`, org)
    await db.$executeRawUnsafe(`ALTER TABLE "RagDocumentHistory" ENABLE TRIGGER "RagDocumentHistory_append_only"`)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocument" WHERE "organizationId" = $1`, org)
    await db.$disconnect()
  }
})
