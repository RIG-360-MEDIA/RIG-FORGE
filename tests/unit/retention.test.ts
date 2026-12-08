// Gap A14: 1-year retention of RAG logs and per-person erasure (dry run first).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { eraseUserData, retentionCutoff, retentionDays, runRagRetention, type RetentionDb } from '../../lib/privacy/retention'

interface Row { id: string; userId?: string; conversationId?: string; queryLogId?: string; createdAt: Date }

/** In-memory stand-in for the five tables, supporting the filters used. */
function fakeDb(seed: Record<'ragFeedback' | 'ragQueryLog' | 'assistantConversation' | 'assistantMessage', Row[]>) {
  const tables = structuredClone(seed)
  const match = (r: Row, w: Record<string, unknown> = {}): boolean =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'OR') return (v as Record<string, unknown>[]).some((c) => match(r, c))
      const val = (r as unknown as Record<string, unknown>)[k]
      if (v && typeof v === 'object' && 'lt' in (v as object)) return (val as Date) < (v as { lt: Date }).lt
      if (v && typeof v === 'object' && 'in' in (v as object)) return (v as { in: unknown[] }).in.includes(val)
      return val === v
    })
  const delegate = (name: keyof typeof tables) => ({
    count: async ({ where }: { where?: Record<string, unknown> } = {}) => tables[name].filter((r) => match(r, where)).length,
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => tables[name].filter((r) => match(r, where)).map((r) => ({ id: r.id })),
    deleteMany: async ({ where }: { where?: Record<string, unknown> } = {}) => {
      const before = tables[name].length
      tables[name] = tables[name].filter((r) => !match(r, where))
      return { count: before - tables[name].length }
    },
  })
  const db = {
    ragFeedback: delegate('ragFeedback'),
    ragQueryLog: delegate('ragQueryLog'),
    assistantConversation: delegate('assistantConversation'),
    assistantMessage: delegate('assistantMessage'),
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  }
  return { db: db as unknown as RetentionDb, tables }
}

const now = new Date('2026-12-09T00:00:00Z')
const old = new Date('2025-11-01T00:00:00Z')
const recent = new Date('2026-12-01T00:00:00Z')

test('retention days: default 365, floor 30, junk ignored', () => {
  assert.equal(retentionDays(undefined), 365)
  assert.equal(retentionDays('400'), 400)
  assert.equal(retentionDays('7'), 30)
  assert.equal(retentionDays('abc'), 365)
  assert.equal(retentionCutoff(now, 365).toISOString(), '2025-12-09T00:00:00.000Z')
})

test('retention: dry run counts, real run deletes only rows past the cutoff', async () => {
  const { db, tables } = fakeDb({
    ragQueryLog: [{ id: 'q1', createdAt: old }, { id: 'q2', createdAt: recent }],
    ragFeedback: [{ id: 'f1', queryLogId: 'q1', createdAt: old }, { id: 'f2', queryLogId: 'q2', createdAt: recent }],
    assistantConversation: [], assistantMessage: [],
  })
  const dry = await runRagRetention({ dryRun: true, now }, db)
  assert.deepEqual([dry.queryLogs, dry.feedback, dry.dryRun], [1, 1, true])
  assert.equal(tables.ragQueryLog.length, 2, 'dry run changes nothing')
  const real = await runRagRetention({ now }, db)
  assert.deepEqual([real.queryLogs, real.feedback], [1, 1])
  assert.deepEqual(tables.ragQueryLog.map((r) => r.id), ['q2'])
  assert.deepEqual(tables.ragFeedback.map((r) => r.id), ['f2'])
})

test('retention tolerates a table that does not exist yet', async () => {
  const { db } = fakeDb({ ragQueryLog: [], ragFeedback: [], assistantConversation: [], assistantMessage: [] })
  const missing = Object.assign(new Error('no table'), { code: 'P2021' })
  ;(db as unknown as { ragFeedback: { count: () => Promise<number> } }).ragFeedback.count = async () => { throw missing }
  const r = await runRagRetention({ dryRun: true, now }, db)
  assert.deepEqual(r.skipped, ['RagFeedback (table not created)'])
})

test('erasure: dry run counts; real run removes the person and only the person', async () => {
  const { db, tables } = fakeDb({
    ragQueryLog: [{ id: 'q1', userId: 'u1', createdAt: recent }, { id: 'q2', userId: 'u2', createdAt: recent }],
    ragFeedback: [{ id: 'f1', userId: 'u1', queryLogId: 'q1', createdAt: recent }, { id: 'f2', userId: 'u2', queryLogId: 'q2', createdAt: recent }],
    assistantConversation: [{ id: 'c1', userId: 'u1', createdAt: recent }, { id: 'c2', userId: 'u2', createdAt: recent }],
    assistantMessage: [
      { id: 'm1', conversationId: 'c1', createdAt: recent }, { id: 'm2', conversationId: 'c1', createdAt: recent },
      { id: 'm3', conversationId: 'c2', createdAt: recent },
    ],
  })
  const dry = await eraseUserData('u1', { dryRun: true }, db)
  assert.deepEqual([dry.queryLogs, dry.feedback, dry.conversations, dry.messages], [1, 1, 1, 2])
  assert.equal(tables.assistantMessage.length, 3, 'dry run changes nothing')
  await eraseUserData('u1', { dryRun: false }, db)
  assert.deepEqual(tables.ragQueryLog.map((r) => r.id), ['q2'])
  assert.deepEqual(tables.ragFeedback.map((r) => r.id), ['f2'])
  assert.deepEqual(tables.assistantConversation.map((r) => r.id), ['c2'])
  assert.deepEqual(tables.assistantMessage.map((r) => r.id), ['m3'])
  const again = await eraseUserData('u1', { dryRun: true }, db)
  assert.deepEqual([again.queryLogs, again.feedback, again.conversations, again.messages], [0, 0, 0, 0], 'nothing left')
})

test('erasure refuses an empty user id', async () => {
  const { db } = fakeDb({ ragQueryLog: [], ragFeedback: [], assistantConversation: [], assistantMessage: [] })
  await assert.rejects(() => eraseUserData('', { dryRun: true }, db))
})
