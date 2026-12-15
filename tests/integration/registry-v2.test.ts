// Registry schema v2 (plan P2 ST2.01.01) against a real database: the CI
// migrations job applies every prisma/manual file twice, then runs this.
// Skips unless DATABASE_URL points at a local database: it writes and deletes
// test rows (organizationId it-v2-*).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'

/** prisma/manual statement split, as scripts/ops/apply-manual-sql.mjs does it. */
function statements(sql: string): string[] {
  const out: string[] = []
  let buf: string[] = []
  let inDollar = false
  for (const line of sql.split(/\r?\n/)) {
    if (!inDollar && /^\s*--/.test(line)) continue
    buf.push(line)
    if (((line.match(/\$\$/g) ?? []).length) % 2 === 1) inDollar = !inDollar
    if (!inDollar && /;\s*$/.test(line)) {
      const s = buf.join('\n').trim()
      if (s) out.push(s)
      buf = []
    }
  }
  return out
}

async function runFile(db: PrismaClient, file: string) {
  const stmts = statements(readFileSync(join('prisma', 'manual', file), 'utf8'))
  await db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s) })
}

async function doc(db: PrismaClient, org: string, id: string, given: Record<string, string> = {}) {
  // An approved row with status 'unknown' needs a review note (v1 check); test rows default to notified.
  const extra = { status: 'notified', ...given }
  const cols = ['id', 'organizationId', 'collection', 'server', 'path', 'fileName', ...Object.keys(extra)]
  const vals = [id, org, 'bylaws', 'WD', `/t/${id}.pdf`, `${id}.pdf`, ...Object.values(extra)]
  const sets = cols.map((c) => `"${c}"`).join(', ')
  const params = vals.map((_, i) => (cols[i] === 'validDuring' ? `$${i + 1}::daterange` : cols[i] === 'effectiveFrom' ? `$${i + 1}::date` : `$${i + 1}`)).join(', ')
  await db.$executeRawUnsafe(`INSERT INTO "RagDocument" (${sets}) VALUES (${params})`, ...vals)
}

async function cleanup(db: PrismaClient, org: string) {
  for (const t of ['RagDocument', 'RagWork', 'RagFieldValue', 'RagCopyCluster', 'RagTableReview']) {
    await db.$executeRawUnsafe(`DELETE FROM "${t}" WHERE "organizationId" = $1`, org)
  }
}

const refused = async (p: Promise<unknown>, pattern: RegExp) => {
  await assert.rejects(p, (e: Error) => pattern.test(e.message))
}

test('v2: two approved in-force editions of one work cannot overlap', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-v2-${Date.now()}-a`
  try {
    await doc(db, org, `${org}-e1`, { workId: `${org}-w`, validDuring: '[2016-01-01,2021-01-01)', reviewStatus: 'approved', instrumentKind: 'principal' })
    // Overlapping and approved: refused by the exclusion constraint.
    await refused(doc(db, org, `${org}-e2`, { workId: `${org}-w`, validDuring: '[2020-06-01,)', reviewStatus: 'approved', instrumentKind: 'principal' }),
      /RagDocument_no_overlapping_in_force|conflicting key value violates exclusion constraint/)
    // The same range while only proposed: allowed (the constraint covers approved rows only).
    await doc(db, org, `${org}-e3`, { workId: `${org}-w`, validDuring: '[2020-06-01,)', reviewStatus: 'proposed', instrumentKind: 'principal' })
    // A kind left empty is still covered (NULL is not "amendment").
    await refused(doc(db, org, `${org}-e4`, { workId: `${org}-w`, validDuring: '[2019-01-01,2019-12-31)', reviewStatus: 'approved' }),
      /RagDocument_no_overlapping_in_force|exclusion constraint/)
    // Back to back is not an overlap ([) ranges).
    await doc(db, org, `${org}-e5`, { workId: `${org}-w`, validDuring: '[2021-01-01,)', reviewStatus: 'approved', instrumentKind: 'principal' })
    // Another work may overlap freely.
    await doc(db, org, `${org}-o1`, { workId: `${org}-w2`, validDuring: '[2016-01-01,)', reviewStatus: 'approved', instrumentKind: 'principal' })
  } finally {
    await cleanup(db, org)
    await db.$disconnect()
  }
})

test('v2: amendments are exempt; open upper bound allowed; empty range refused', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-v2-${Date.now()}-b`
  try {
    await doc(db, org, `${org}-base`, { workId: `${org}-w`, validDuring: '[2016-01-01,)', reviewStatus: 'approved', instrumentKind: 'principal' })
    await doc(db, org, `${org}-am1`, { workId: `${org}-w`, validDuring: '[2018-03-01,)', reviewStatus: 'approved', instrumentKind: 'amendment' })
    await doc(db, org, `${org}-am2`, { workId: `${org}-w`, validDuring: '[2019-03-01,)', reviewStatus: 'approved', instrumentKind: 'amendment' })
    const open = await db.$queryRawUnsafe<Array<{ inf: boolean }>>(`SELECT upper_inf("validDuring") AS inf FROM "RagDocument" WHERE "id" = $1`, `${org}-base`)
    assert.equal(open[0]!.inf, true)
    // valid_from = valid_to is an empty range: refused.
    await refused(doc(db, org, `${org}-empty`, { workId: `${org}-w2`, validDuring: '[2020-01-01,2020-01-01)' }), /RagDocument_validDuring_not_empty/)
    // A document never amends itself.
    await refused(db.$executeRawUnsafe(`UPDATE "RagDocument" SET "amendsIds" = ARRAY["id"] WHERE "id" = $1`, `${org}-am1`), /RagDocument_amendsIds_no_self/)
  } finally {
    await cleanup(db, org)
    await db.$disconnect()
  }
})

test('v2: defaults and checks on the new tables', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-v2-${Date.now()}-c`
  try {
    await doc(db, org, `${org}-d`)
    const row = await db.$queryRawUnsafe<Array<{ reviewStatus: string; amendsIds: string[]; version: number }>>(
      `SELECT "reviewStatus", "amendsIds", "version" FROM "RagDocument" WHERE "id" = $1`, `${org}-d`)
    assert.equal(row[0]!.reviewStatus, 'proposed')
    assert.deepEqual(row[0]!.amendsIds, [])
    assert.equal(row[0]!.version, 1)

    // A field value defaults to proposed; "approved" needs a reviewer (no bulk approval without a person).
    const fv = (id: string) => db.$executeRawUnsafe(
      `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "sourceSpan", "confidence")
       VALUES ($1, $2, $3, 'jurisdictionState', '"Uttarakhand"', 'h1', 'rule', '{"page":1,"start":0,"end":11,"quote":"Uttarakhand"}', 0.95)`,
      id, org, `${org}-d`)
    await fv(`${org}-f1`)
    const f = await db.$queryRawUnsafe<Array<{ reviewStatus: string }>>(`SELECT "reviewStatus" FROM "RagFieldValue" WHERE "id" = $1`, `${org}-f1`)
    assert.equal(f[0]!.reviewStatus, 'proposed')
    await refused(db.$executeRawUnsafe(`UPDATE "RagFieldValue" SET "reviewStatus" = 'approved' WHERE "id" = $1`, `${org}-f1`), /RagFieldValue_approved_needs_reviewer/)
    // Same proposal again (same document, field, source, value): refused by the unique key, so a re-run is idempotent with ON CONFLICT.
    await refused(fv(`${org}-f2`), /already exists|RagFieldValue_doc_field_source_value_key|unique/)
    // A rule or LLM proposal without a span is refused.
    await refused(db.$executeRawUnsafe(
      `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source") VALUES ($1, $2, $3, 'status', '"notified"', 'h3', 'llm')`,
      `${org}-f3`, org, `${org}-d`), /RagFieldValue_extracted_needs_span/)
    // Confidence is a probability.
    await refused(db.$executeRawUnsafe(
      `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "confidence") VALUES ($1, $2, $3, 'status', '"notified"', 'h4', 'manual', 1.5)`,
      `${org}-f4`, org, `${org}-d`), /RagFieldValue_confidence_range/)
    // Two approved values of one field of one document: refused.
    await db.$executeRawUnsafe(`UPDATE "RagFieldValue" SET "reviewStatus" = 'approved', "reviewedBy" = 'u1', "reviewedAt" = now() WHERE "id" = $1`, `${org}-f1`)
    await db.$executeRawUnsafe(
      `INSERT INTO "RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source") VALUES ($1, $2, $3, 'jurisdictionState', '"Uttar Pradesh"', 'h5', 'manual')`,
      `${org}-f5`, org, `${org}-d`)
    await refused(db.$executeRawUnsafe(`UPDATE "RagFieldValue" SET "reviewStatus" = 'approved', "reviewedBy" = 'u2', "reviewedAt" = now() WHERE "id" = $1`, `${org}-f5`),
      /one approved value per document field/)

    // Copy clusters: a near (MinHash) cluster is a proposal; confirmed needs a person; method is checked.
    await db.$executeRawUnsafe(`INSERT INTO "RagCopyCluster" ("id", "organizationId", "collection", "method", "jaccard") VALUES ($1, $2, 'bylaws', 'minhash', 0.93)`, `${org}-c1`, org)
    const c = await db.$queryRawUnsafe<Array<{ status: string }>>(`SELECT "status" FROM "RagCopyCluster" WHERE "id" = $1`, `${org}-c1`)
    assert.equal(c[0]!.status, 'proposed')
    await refused(db.$executeRawUnsafe(`UPDATE "RagCopyCluster" SET "status" = 'confirmed' WHERE "id" = $1`, `${org}-c1`), /RagCopyCluster_confirmed_needs_person/)
    await refused(db.$executeRawUnsafe(`INSERT INTO "RagCopyCluster" ("id", "organizationId", "collection", "method") VALUES ($1, $2, 'bylaws', 'fuzzy')`, `${org}-c2`, org), /RagCopyCluster_method_valid/)
    await refused(db.$executeRawUnsafe(`INSERT INTO "RagCopyCluster" ("id", "organizationId", "collection", "method") VALUES ($1, $2, 'bylaws', 'exact')`, `${org}-c3`, org), /RagCopyCluster_exact_needs_hash/)

    // Table review queue and page quality exist with their defaults.
    await db.$executeRawUnsafe(`INSERT INTO "RagTableReview" ("id", "organizationId", "documentId", "page", "failedChecks") VALUES ($1, $2, $3, 13, ARRAY['header_count'])`, `${org}-t1`, org, `${org}-d`)
    const t = await db.$queryRawUnsafe<Array<{ status: string; priority: number }>>(`SELECT "status", "priority" FROM "RagTableReview" WHERE "id" = $1`, `${org}-t1`)
    assert.deepEqual({ ...t[0] }, { status: 'open', priority: 3 })
    await db.$executeRawUnsafe(`INSERT INTO page_quality (organization_id, doc_id, page, route) VALUES ($1, $2, 1, 'keep')`, org, `${org}-d`)
    await db.$executeRawUnsafe(`DELETE FROM page_quality WHERE organization_id = $1`, org)
  } finally {
    await cleanup(db, org)
    await db.$disconnect()
  }
})

test('v2 backfill: one work per family, validity from successors, nothing approved, re-runnable', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-v2-${Date.now()}-d`
  try {
    await doc(db, org, `${org}-2008`, { familyId: `${org}-fam`, effectiveFrom: '2008-04-01', status: 'superseded', dateSource: 'title_page' })
    await doc(db, org, `${org}-2016`, { familyId: `${org}-fam`, effectiveFrom: '2016-07-01', status: 'notified', dateSource: 'title_page', supersedesId: `${org}-2008` })
    await doc(db, org, `${org}-alone`, { effectiveFrom: '2019-01-01', status: 'notified', dateSource: 'title_page' })
    await doc(db, org, `${org}-undated`, { familyId: `${org}-fam` })
    await runFile(db, '2026-12-15-rag-registry-v2-backfill.sql')
    await runFile(db, '2026-12-15-rag-registry-v2-backfill.sql') // twice: no error, no duplicates
    const rows = await db.$queryRawUnsafe<Array<{ id: string; workId: string | null; vd: string | null; reviewStatus: string }>>(
      `SELECT "id", "workId", "validDuring"::text AS vd, "reviewStatus" FROM "RagDocument" WHERE "organizationId" = $1 ORDER BY "id"`, org)
    const by = Object.fromEntries(rows.map((r) => [r.id.slice(org.length + 1), r]))
    assert.equal(by['2008']!.workId, by['2016']!.workId, 'one work per family')
    assert.equal(by['undated']!.workId, by['2016']!.workId)
    assert.notEqual(by['alone']!.workId, by['2016']!.workId, 'a document with no family gets its own work')
    assert.equal(by['2008']!.vd, '[2008-04-01,2016-07-01)', 'ends where its successor starts')
    assert.equal(by['2016']!.vd, '[2016-07-01,)')
    assert.equal(by['alone']!.vd, '[2019-01-01,)')
    assert.equal(by['undated']!.vd, null, 'no date, no range')
    assert.ok(rows.every((r) => r.reviewStatus === 'proposed'), 'backfill approves nothing')
    const works = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagWork" WHERE "organizationId" = $1`, org)
    assert.equal(works[0]!.n, 2)
    // Each backfilled value is recorded as a proposal with its source, never approved.
    const fv = await db.$queryRawUnsafe<Array<{ field: string; n: number; approved: number }>>(
      `SELECT "field", count(*)::int AS n, count(*) FILTER (WHERE "reviewStatus" = 'approved')::int AS approved FROM "RagFieldValue" WHERE "organizationId" = $1 AND "source" = 'backfill' GROUP BY "field" ORDER BY "field"`, org)
    assert.deepEqual(fv.map((r) => ({ ...r })), [
      { field: 'validDuring', n: 3, approved: 0 },
      { field: 'workId', n: 4, approved: 0 },
    ])
  } finally {
    await cleanup(db, org)
    await db.$disconnect()
  }
})

test('v2 backfill: an approved overlap is left empty and listed, never forced', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const org = `it-v2-${Date.now()}-e`
  try {
    // Two approved editions of one family, no supersession link: both would be [from,) and overlap.
    await doc(db, org, `${org}-a`, { familyId: `${org}-fam`, effectiveFrom: '2010-01-01', status: 'notified', dateSource: 'title_page', reviewStatus: 'approved', reviewedBy: 'u', instrumentKind: 'principal' })
    await doc(db, org, `${org}-b`, { familyId: `${org}-fam`, effectiveFrom: '2015-01-01', status: 'notified', dateSource: 'title_page', reviewStatus: 'approved', reviewedBy: 'u', instrumentKind: 'principal' })
    await runFile(db, '2026-12-15-rag-registry-v2-backfill.sql')
    const rows = await db.$queryRawUnsafe<Array<{ id: string; vd: string | null }>>(
      `SELECT "id", "validDuring"::text AS vd FROM "RagDocument" WHERE "organizationId" = $1 ORDER BY "id"`, org)
    assert.equal(rows.filter((r) => r.vd !== null).length, 1, 'the second overlapping range is not written')
    const listed = await db.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM "RagFieldValue" WHERE "organizationId" = $1 AND "field" = 'validDuring' AND "reviewNote" LIKE 'overlap%'`, org)
    assert.equal(listed[0]!.n, 1, 'the refused range is kept as a proposal for the lineage review')
  } finally {
    await cleanup(db, org)
    await db.$disconnect()
  }
})
