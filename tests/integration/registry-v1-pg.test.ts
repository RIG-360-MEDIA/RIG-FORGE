// RT-B-02 (#36) against a real database: production before
// 2026-12-15-rag-registry-v2.sql has no workId / validDuring / amendsIds /
// instrumentKind / copyClusterId. The registry readers (admin list, detail,
// edit) and ingest-date recording must work there through the app's guard.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'

import { resetSchemaFeatures } from '../../lib/schema-features'
import { registryExpandGuard } from '../../lib/registry/expand-guard'
import { recordIngestDate, type RegistryIngestDb } from '../../lib/registry/ingest'
import { v1Schema } from './helpers/v1-schema'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'
const V2 = ['workId', 'validDuring', 'amendsIds', 'instrumentKind', 'copyClusterId']

test('v1 RagDocument: an unguarded read fails (the hazard), guarded reads, updates and ingest work', { skip }, async () => {
  resetSchemaFeatures()
  const v1 = await v1Schema(url, { RagDocument: V2, RagDocumentHistory: [] })
  const raw: PrismaClient = v1.db
  const db = raw.$extends(registryExpandGuard(raw))
  try {
    await assert.rejects(raw.ragDocument.findFirst())
    const path = 'Bylaws/MP/it-v1-rules-2012.pdf'
    await recordIngestDate('it-org', 'it-srv', path, 'Madhya Pradesh Bhumi Vikas Rules, 2012', 'bylaws', db as unknown as RegistryIngestDb)
    const row = await db.ragDocument.findFirst({ where: { organizationId: 'it-org', path } })
    assert.equal(row?.path, path)
    assert.equal((await db.ragDocument.findMany({ where: { organizationId: 'it-org' } })).length, 1)
    const updated = await db.ragDocument.update({ where: { id: row!.id }, data: { reviewNote: 'checked', version: { increment: 1 } } })
    assert.equal(updated.reviewNote, 'checked')
    assert.equal(await raw.ragDocumentHistory.count({ where: { documentId: row!.id } }), 1)
  } finally { await v1.drop() }
})
