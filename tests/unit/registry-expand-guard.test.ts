// RT-B-02 (#36): RagDocument gains workId / amendsIds / instrumentKind /
// copyClusterId. Until the owner applies 2026-12-15-rag-registry-v2.sql,
// every RagDocument read without a select must ask only for the v1 columns,
// and a new registry row must be written without Prisma create.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { resetSchemaFeatures } from '../../lib/schema-features'
import { REGISTRY_V1_COLUMNS, REGISTRY_V2_COLUMNS, legacyRegistryArgs } from '../../lib/registry/expand-guard'
import { recordIngestDate, type RegistryIngestDb } from '../../lib/registry/ingest'

function modelScalars(model: string): string[] {
  const schema = readFileSync(join('prisma', 'schema.prisma'), 'utf8')
  const body = schema.split(new RegExp(`\\nmodel ${model} \\{`))[1]!.split(/\n\}/)[0]!
  const scalar = /^(String|Int|Float|Boolean|DateTime|Json|BigInt|Decimal|Bytes)(\[\])?\??$/
  return body.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2 && !p[0]!.startsWith('/') && !p[0]!.startsWith('@') && scalar.test(p[1]!)).map((p) => p[0]!)
}

test('v1 + v2 column lists cover every RagDocument scalar in schema.prisma, with no overlap', () => {
  const all = modelScalars('RagDocument')
  assert.deepEqual([...REGISTRY_V1_COLUMNS, ...REGISTRY_V2_COLUMNS].sort(), [...all].sort())
  assert.equal(REGISTRY_V1_COLUMNS.some((c) => (REGISTRY_V2_COLUMNS as readonly string[]).includes(c)), false)
})

test('legacy args: a row-returning call without select gets the v1 columns; include is kept', () => {
  const a = legacyRegistryArgs<Record<string, unknown>>('findFirst', { where: { id: 'x' } }) as { select: Record<string, boolean> }
  assert.deepEqual(Object.keys(a.select).sort(), [...REGISTRY_V1_COLUMNS].sort())
  const b = legacyRegistryArgs<Record<string, unknown>>('findMany', { include: { history: true } }) as { select: Record<string, unknown>; include?: unknown }
  assert.equal(b.select.history, true)
  assert.equal('include' in b, false)
  for (const op of ['update', 'upsert', 'delete', 'create', 'findUnique', 'findUniqueOrThrow', 'findFirstOrThrow']) {
    assert.ok((legacyRegistryArgs<Record<string, unknown>>(op, { where: {} }) as { select?: unknown }).select, op)
  }
})

test('legacy args: an explicit select, and calls that return no rows, are left alone', () => {
  const sel = { where: {}, select: { id: true } }
  assert.equal(legacyRegistryArgs('findFirst', sel), sel)
  const upd = { where: {}, data: {} }
  for (const op of ['updateMany', 'deleteMany', 'count', 'aggregate', 'groupBy', 'createMany']) assert.equal(legacyRegistryArgs(op, upd), upd, op)
})

function fakeDb(columns: string[]) {
  const inserts: Array<{ sql: string; values: unknown[] }> = []
  const creates: unknown[] = []
  const history: unknown[] = []
  const db = {
    inserts, creates, history,
    async $queryRawUnsafe<T>(_sql: string, table: unknown): Promise<T> { return (table === 'RagDocument' ? columns : ['id']).map((column_name) => ({ column_name })) as T },
    async $executeRawUnsafe(sql: string, ...values: unknown[]) { inserts.push({ sql, values }); return 1 },
    ragDocument: {
      async findUnique() { return null },
      async create(args: unknown) { creates.push(args); return { id: 'made' } },
      async update() { return {} },
    },
    ragDocumentHistory: { async create(args: unknown) { history.push(args); return {} } },
  }
  return db as typeof db & RegistryIngestDb
}

test('ingest on a v1 database: a new file gets its registry row by a v1-column insert, then its history row', async () => {
  resetSchemaFeatures()
  const db = fakeDb([...REGISTRY_V1_COLUMNS])
  await recordIngestDate('org', 'srv', 'Bylaws/MP/mp-bhumi-vikas-2012.pdf', 'Madhya Pradesh Bhumi Vikas Rules, 2012', 'bylaws', db)
  assert.equal(db.creates.length, 0)
  assert.equal(db.inserts.length, 1)
  assert.match(db.inserts[0]!.sql, /^INSERT INTO "RagDocument" /)
  for (const c of REGISTRY_V2_COLUMNS) assert.doesNotMatch(db.inserts[0]!.sql, new RegExp(`"${c}"`))
  assert.equal(db.history.length, 1)
})

test('ingest on a v2 database: Prisma create, as before', async () => {
  resetSchemaFeatures()
  const db = fakeDb([...REGISTRY_V1_COLUMNS, ...REGISTRY_V2_COLUMNS])
  await recordIngestDate('org', 'srv', 'Bylaws/MP/mp-bhumi-vikas-2012.pdf', 'Madhya Pradesh Bhumi Vikas Rules, 2012', 'bylaws', db)
  assert.equal(db.creates.length, 1)
  assert.equal(db.inserts.length, 0)
})
