// RT-B-01 (#44) against a real database: the feedback lookup works on a copy
// of RagQueryLog without the eval columns (production before the SQL).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { insertColumns, resetSchemaFeatures } from '../../lib/schema-features'
import { findFeedbackLog, type FeedbackLogDb } from '../../lib/feedback/log-lookup'
import { v1Schema } from './helpers/v1-schema'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)

test('v1 RagQueryLog: the feedback route finds the caller\'s row', { skip: !local && 'no local DATABASE_URL' }, async () => {
  resetSchemaFeatures()
  const v1 = await v1Schema(url, { RagQueryLog: ['isEval', 'evalRunId', 'questionSha256', 'questionEnc'] })
  try {
    const id = randomUUID()
    // Prisma create cannot write the v1 table (it sends the isEval default); production rows come from the v1 insert.
    await insertColumns(v1.db, 'RagQueryLog', { id, organizationId: 'it-org', userId: 'it-user', route: 'bylaws_tab', source: 'bylaws', question: 'q', outcome: 'answered' })
    const log = await findFeedbackLog(id, 'it-user', v1.db as unknown as FeedbackLogDb)
    assert.deepEqual(log, { id, route: 'bylaws_tab', isEval: false })
  } finally { await v1.drop() }
})
