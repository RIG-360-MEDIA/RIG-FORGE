// RT-B-01: the query log must keep working when #42 merges before its SQL
// (2026-12-15-rag-query-log-eval.sql) is applied, and a failed write must be
// logged, never silent.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

import { resetSchemaFeatures } from '../../lib/schema-features'
import { logRagQuery, queryLogHealth, queryLogSelfTest, queryLogWritten, resetQueryLogHealth } from '../../lib/rag/query-log'

const V1 = ['id', 'organizationId', 'userId', 'route', 'source', 'question', 'state', 'area', 'outcome', 'passages', 'topScore', 'allMatched', 'cited', 'provider', 'model', 'latencyMs', 'versions', 'createdAt']
const V2 = [...V1, 'isEval', 'evalRunId', 'questionSha256', 'questionEnc']

type Args = { data: Record<string, unknown>; select?: Record<string, boolean> }
function fakeDb(columns: string[], opts: { createFails?: Error } = {}) {
  const creates: Args[] = []
  const db = {
    creates,
    async $queryRawUnsafe<T>(_sql: string, table: unknown): Promise<T> {
      return (table === 'RagQueryLog' ? columns.map((column_name) => ({ column_name })) : []) as T
    },
    ragQueryLog: {
      async create(args: Args) {
        creates.push(args)
        if (opts.createFails) throw opts.createFails
        return { id: args.data.id }
      },
      async count() { return 1 },
      async deleteMany() { return { count: 1 } },
    },
  }
  return db as typeof db & Parameters<typeof logRagQuery>[1]
}

const entry = { organizationId: 'org', userId: 'u1', route: 'bylaws_tab' as const, source: 'bylaws' as const, question: 'FAR for 150 sq m', outcome: 'answered' as const }
const evalFields = { evalRunId: 'run-1', questionSha256: 'ab'.repeat(32), questionEnc: Buffer.from('x') }

test('v1 database (SQL not applied): a normal row is written and asks Prisma to return only the id', async () => {
  resetSchemaFeatures(); resetQueryLogHealth()
  const db = fakeDb(V1)
  const id = logRagQuery(entry, db)
  assert.equal(await queryLogWritten(id), true)
  assert.equal(db.creates.length, 1)
  assert.deepEqual(db.creates[0]!.select, { id: true })
  for (const k of ['isEval', 'evalRunId', 'questionSha256', 'questionEnc']) assert.equal(k in db.creates[0]!.data, false, k)
})

test('v1 database: an eval row is not written, and the failure is logged with the SQL file to apply', async () => {
  resetSchemaFeatures(); resetQueryLogHealth()
  const err = mock.method(console, 'error', () => {})
  try {
    const db = fakeDb(V1)
    const id = logRagQuery({ ...entry, eval: evalFields }, db)
    assert.equal(await queryLogWritten(id), false)
    assert.equal(db.creates.length, 0)
    assert.equal(queryLogHealth().failures, 1)
    assert.match(queryLogHealth().lastError?.message ?? '', /2026-12-15-rag-query-log-eval\.sql/)
    assert.equal(err.mock.callCount(), 1)
  } finally { err.mock.restore() }
})

test('v2 database: an eval row carries the eval columns', async () => {
  resetSchemaFeatures(); resetQueryLogHealth()
  const db = fakeDb(V2)
  const id = logRagQuery({ ...entry, eval: evalFields }, db)
  assert.equal(await queryLogWritten(id), true)
  assert.equal(db.creates[0]!.data.isEval, true)
  assert.equal(db.creates[0]!.data.question, null)
})

test('a failed write is logged on the first failure, not only counted', async () => {
  resetSchemaFeatures(); resetQueryLogHealth()
  const err = mock.method(console, 'error', () => {})
  try {
    const db = fakeDb(V1, { createFails: new Error('The column `RagQueryLog.isEval` does not exist in the current database.') })
    assert.equal(await queryLogWritten(logRagQuery(entry, db)), false)
    assert.equal(err.mock.callCount(), 1)
    assert.equal(queryLogHealth().failures, 1)
  } finally { err.mock.restore() }
})

test('self-test on a v1 database writes with select id only', async () => {
  resetSchemaFeatures(); resetQueryLogHealth()
  const db = fakeDb(V1)
  const r = await queryLogSelfTest('org', db)
  assert.equal(r.ok, true)
  assert.deepEqual(db.creates[0]!.select, { id: true })
})
