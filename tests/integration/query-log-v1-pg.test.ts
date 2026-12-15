// RT-B-01 against a real database: production before
// 2026-12-15-rag-query-log-eval.sql is applied has no isEval / evalRunId /
// questionSha256 / questionEnc. The query log, its self-test (health/search)
// and the feedback lookup must still work there.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resetSchemaFeatures } from '../../lib/schema-features'
import { logRagQuery, queryLogSelfTest, queryLogWritten } from '../../lib/rag/query-log'
import { v1Schema } from './helpers/v1-schema'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'
const EVAL_COLS = ['isEval', 'evalRunId', 'questionSha256', 'questionEnc']

test('v1 RagQueryLog: a plain Prisma create (RETURNING every column) fails - the hazard is real', { skip }, async () => {
  const v1 = await v1Schema(url, { RagQueryLog: EVAL_COLS })
  try {
    await assert.rejects(v1.db.ragQueryLog.create({ data: { id: 'it-hazard', organizationId: 'it-org', route: 'bylaws_tab', source: 'bylaws', question: 'q', outcome: 'answered' } }))
  } finally { await v1.drop() }
})

test('v1 RagQueryLog: logRagQuery, the self-test and the feedback lookup all work', { skip }, async () => {
  resetSchemaFeatures()
  const v1 = await v1Schema(url, { RagQueryLog: EVAL_COLS })
  const db = v1.db as unknown as Parameters<typeof logRagQuery>[1]
  try {
    const id = logRagQuery({ organizationId: 'it-org', userId: 'it-user', route: 'bylaws_tab', source: 'bylaws', question: 'FAR for 150 sq m', outcome: 'answered' }, db)
    assert.equal(await queryLogWritten(id), true)
    const self = await queryLogSelfTest('it-org', db)
    assert.equal(self.ok, true, self.error)
    const found = await v1.db.ragQueryLog.findFirst({ where: { id, userId: 'it-user' }, select: { id: true, route: true } })
    assert.equal(found?.id, id)
  } finally { await v1.drop() }
})
