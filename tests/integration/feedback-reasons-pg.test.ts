// Plan ST0.12.02 against a real database (CI migrations job): the widened
// reasons are accepted by the CHECK, and one user has one feedback per answer.
// Skips unless DATABASE_URL points at a local database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

import { feedbackRecord, validateFeedback } from '../../lib/feedback/feedback'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)

test('new reasons stored, linked to the query-log row; voting again replaces the vote', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const logId = randomUUID()
  try {
    await db.ragQueryLog.create({ data: { id: logId, organizationId: 'it-org', route: 'bylaws_tab', source: 'bylaws', question: 'q', outcome: 'answered' } })
    const env = { NEXT_PUBLIC_FEEDBACK_REASONS_V2: '1' }
    for (const reasons of [['missing_citation'], ['unnecessary_question', 'old_document']]) {
      const v = validateFeedback({ queryLogId: logId, rating: 'down', reasons }, env)
      assert.ok(v.ok)
      if (!v.ok) return
      const rec = feedbackRecord('it-user', { id: logId, route: 'bylaws_tab' }, v.value)
      await db.ragFeedback.upsert({ ...rec, create: { ...rec.create, organizationId: 'it-org' } })
    }
    const rows = await db.ragFeedback.findMany({ where: { queryLogId: logId } })
    assert.equal(rows.length, 1)
    assert.deepEqual(rows[0]!.reasons, ['unnecessary_question', 'old_document'])
    await assert.rejects(db.ragFeedback.create({ data: { organizationId: 'it-org', userId: 'it-user-2', queryLogId: logId, route: 'bylaws_tab', rating: 'down', reasons: ['made_up'] } }))
  } finally {
    await db.ragFeedback.deleteMany({ where: { queryLogId: logId } })
    await db.ragQueryLog.deleteMany({ where: { id: logId } })
    await db.$disconnect()
  }
})
