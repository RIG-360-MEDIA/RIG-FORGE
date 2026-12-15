// Plan S0.08 (ST0.08.01-02) against a real database (CI migrations job, after
// prisma/manual is applied twice). Skips unless DATABASE_URL points at a local
// database: it writes and deletes test rows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

import { ageDecrypt, generateIdentity } from '../../lib/eval-traffic/age'
import { prismaAuditStore, prismaNonceStore } from '../../lib/eval-traffic/gate'
import { evalLogFields, realQueryLogWhere } from '../../lib/eval-traffic/verify'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'

test('nonce claims are atomic: 10 concurrent claims of one nonce, exactly one wins', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const store = prismaNonceStore(db)
  const nonce = `it-${randomUUID()}`
  try {
    const results = await Promise.all(Array.from({ length: 10 }, () => store.claim(nonce, Date.now())))
    assert.equal(results.filter(Boolean).length, 1)
  } finally {
    await db.evalNonce.deleteMany({ where: { nonce } })
    await db.$disconnect()
  }
})

test('RagQueryLog: an eval row cannot hold plaintext; a hashed+encrypted one can; stats exclude it', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const owner = generateIdentity()
  const evalUser = `it-eval-${randomUUID()}`
  const ids = [randomUUID(), randomUUID(), randomUUID()]
  const base = { organizationId: 'it-org', route: 'bylaws_tab', source: 'bylaws', outcome: 'answered' }
  try {
    await assert.rejects(db.ragQueryLog.create({ data: { ...base, id: ids[0]!, userId: evalUser, question: 'plain text', isEval: true, questionSha256: 'x', questionEnc: Buffer.from('x') } }), /RagQueryLog_eval_no_plaintext|check constraint/i)
    await assert.rejects(db.ragQueryLog.create({ data: { ...base, id: ids[0]!, userId: 'it-user', question: null } }), /RagQueryLog_eval_no_plaintext|check constraint/i)
    const f = evalLogFields('FAR for 150 sq m', 'run-it', owner.recipient)
    await db.ragQueryLog.create({ data: { ...base, id: ids[1]!, userId: evalUser, question: null, ...f } })
    await db.ragQueryLog.create({ data: { ...base, id: ids[2]!, userId: 'it-user', question: 'FAR for 150 sq m' } })
    const row = await db.ragQueryLog.findUniqueOrThrow({ where: { id: ids[1]! } })
    assert.equal(row.question, null)
    assert.equal(ageDecrypt(Buffer.from(row.questionEnc!), owner.identity).toString(), 'FAR for 150 sq m')
    const real = await db.ragQueryLog.findMany({ where: { id: { in: ids }, ...realQueryLogWhere({ accountUserId: evalUser }) }, select: { id: true } })
    assert.deepEqual(real.map((r) => r.id), [ids[2]])
  } finally {
    await db.ragQueryLog.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  }
})

test('RagTrace rows reference their RagQueryLog row and go with it', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const id = randomUUID()
  try {
    await assert.rejects(db.ragTrace.create({ data: { organizationId: 'it-org', queryLogId: `missing-${id}`, stage: 'route', payload: {} } }))
    await db.ragQueryLog.create({ data: { id, organizationId: 'it-org', route: 'bylaws_tab', source: 'bylaws', question: 'q', outcome: 'answered' } })
    await db.ragTrace.createMany({ data: [
      { organizationId: 'it-org', queryLogId: id, stage: 'route', payload: { route: 'bylaws_tab', source: 'bylaws', class: null }, ms: 0 },
      { organizationId: 'it-org', queryLogId: id, stage: 'answer', payload: { disposition: 'answered', cited: 1 }, ms: 900 },
    ] })
    assert.equal(await db.ragTrace.count({ where: { queryLogId: id } }), 2)
    await db.ragQueryLog.delete({ where: { id } })
    assert.equal(await db.ragTrace.count({ where: { queryLogId: id } }), 0, 'cascade on delete')
  } finally {
    await db.ragQueryLog.deleteMany({ where: { id } })
    await db.$disconnect()
  }
})

test('EvalAudit: rows written by the gate store; unknown outcomes refused', { skip }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const runId = `it-${randomUUID()}`
  try {
    await prismaAuditStore(db).write({ accountId: 'u', route: 'bylaws_tab', requestBytes: 10, responseBytes: null, outcome: 'rejected', reason: 'bad-signature', answerSha256: null, runId, docIds: null })
    assert.equal(await db.evalAudit.count({ where: { runId } }), 1)
    await assert.rejects(db.evalAudit.create({ data: { route: 'bylaws_tab', requestBytes: 1, outcome: 'maybe', runId } }))
  } finally {
    await db.evalAudit.deleteMany({ where: { runId } })
    await db.$disconnect()
  }
})
