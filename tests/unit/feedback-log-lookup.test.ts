// RT-B-01 (#44): the feedback route must find its query-log row on a database
// where 2026-12-15-rag-query-log-eval.sql is not applied yet (no isEval).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resetSchemaFeatures } from '../../lib/schema-features'
import { findFeedbackLog, type FeedbackLogDb } from '../../lib/feedback/log-lookup'

function fakeDb(columns: string[], row: Record<string, unknown> | null) {
  const selects: Array<Record<string, boolean>> = []
  const db = {
    selects,
    async $queryRawUnsafe<T>(): Promise<T> { return columns.map((column_name) => ({ column_name })) as T },
    ragQueryLog: {
      async findFirst(args: { where: unknown; select: Record<string, boolean> }) {
        selects.push(args.select)
        if (!row) return null
        return Object.fromEntries(Object.keys(args.select).map((k) => [k, row[k]]))
      },
    },
  }
  return db as typeof db & FeedbackLogDb
}

test('v1 database: the lookup does not select isEval and reports the row as not eval', async () => {
  resetSchemaFeatures()
  const db = fakeDb(['id', 'route', 'userId'], { id: 'l1', route: 'bylaws_tab' })
  const log = await findFeedbackLog('l1', 'u1', db)
  assert.deepEqual(log, { id: 'l1', route: 'bylaws_tab', isEval: false })
  assert.equal('isEval' in db.selects[0]!, false)
})

test('v2 database: isEval is read from the row', async () => {
  resetSchemaFeatures()
  const db = fakeDb(['id', 'route', 'userId', 'isEval'], { id: 'l1', route: 'chat_docs', isEval: true })
  assert.deepEqual(await findFeedbackLog('l1', 'u1', db), { id: 'l1', route: 'chat_docs', isEval: true })
})

test('unknown row: null', async () => {
  resetSchemaFeatures()
  assert.equal(await findFeedbackLog('nope', 'u1', fakeDb(['id', 'route', 'isEval'], null)), null)
})
