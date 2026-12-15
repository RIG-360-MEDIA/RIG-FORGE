// RT-B-01/02 (expand-then-deploy guard): code that needs new columns checks
// for them once (information_schema, cached) and falls back to the current
// behaviour when the owner has not applied the SQL yet.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { hasColumns, hasTable, resetSchemaFeatures, SCHEMA_RECHECK_MS } from '../../lib/schema-features'

function fakeDb(tables: Record<string, string[]>, opts: { fail?: boolean } = {}) {
  const calls: string[] = []
  return {
    calls,
    async $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> {
      if (opts.fail) throw new Error('connection refused')
      assert.match(sql, /information_schema\.columns/)
      const table = String(values[0])
      calls.push(table)
      return (tables[table] ?? []).map((column_name) => ({ column_name })) as T
    },
  }
}

test('hasColumns: true only when every column exists; one information_schema query per table', async () => {
  resetSchemaFeatures()
  const db = fakeDb({ RagQueryLog: ['id', 'question', 'isEval', 'evalRunId'] })
  assert.equal(await hasColumns('RagQueryLog', ['isEval', 'evalRunId'], db), true)
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], db), true)
  assert.deepEqual(db.calls, ['RagQueryLog'])
})

test('hasColumns: a missing column gives false, and is checked again only after the recheck window', async () => {
  resetSchemaFeatures()
  const db = fakeDb({ RagQueryLog: ['id', 'question'] })
  let now = 1_000_000
  const clock = () => now
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], db, clock), false)
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], db, clock), false)
  assert.equal(db.calls.length, 1)
  now += SCHEMA_RECHECK_MS + 1
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], db, clock), false)
  assert.equal(db.calls.length, 2)
})

test('hasColumns: once the SQL is applied the new columns are seen after the recheck window, no restart', async () => {
  resetSchemaFeatures()
  const tables: Record<string, string[]> = { RagDocument: ['id', 'title'] }
  const db = fakeDb(tables)
  let now = 0
  assert.equal(await hasColumns('RagDocument', ['workId'], db, () => now), false)
  tables.RagDocument = ['id', 'title', 'workId']
  now = SCHEMA_RECHECK_MS + 1
  assert.equal(await hasColumns('RagDocument', ['workId'], db, () => now), true)
})

test('hasColumns: a failed check gives false (fallback path) and is not cached', async () => {
  resetSchemaFeatures()
  const down = fakeDb({}, { fail: true })
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], down), false)
  const up = fakeDb({ RagQueryLog: ['isEval'] })
  assert.equal(await hasColumns('RagQueryLog', ['isEval'], up), true)
})

test('hasTable: false for a table that is not created yet', async () => {
  resetSchemaFeatures()
  const db = fakeDb({ RagQueryLog: ['id'] })
  assert.equal(await hasTable('RagTrace', db), false)
  assert.equal(await hasTable('RagQueryLog', db), true)
})

test('insertColumns: parameterised INSERT of exactly the given columns, casts applied, undefined left out', async () => {
  const { insertColumns } = await import('../../lib/schema-features')
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const db = { async $executeRawUnsafe(sql: string, ...values: unknown[]) { calls.push({ sql, values }); return 1 } }
  await insertColumns(db, 'RagQueryLog', { id: 'a', question: 'q', passages: [{ p: 1 }], skipped: undefined, topScore: null }, { passages: 'jsonb' })
  assert.equal(calls[0]!.sql, 'INSERT INTO "RagQueryLog" ("id", "question", "passages", "topScore") VALUES ($1, $2, $3::jsonb, $4)')
  assert.deepEqual(calls[0]!.values, ['a', 'q', '[{"p":1}]', null])
})

test('insertColumns: refuses a table or column name that is not a plain identifier', async () => {
  const { insertColumns } = await import('../../lib/schema-features')
  const db = { async $executeRawUnsafe() { return 1 } }
  await assert.rejects(insertColumns(db, 'RagQueryLog"; DROP TABLE x; --', { id: 'a' }), /bad identifier/)
  await assert.rejects(insertColumns(db, 'RagQueryLog', { 'id" text': 'a' }), /bad identifier/)
  await assert.rejects(insertColumns(db, 'RagQueryLog', { id: 'a' }, { id: 'text; drop' }), /bad identifier/)
})
