import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { diffFields, redact } from '../../lib/audit/admin-audit'
import { actorLabel, mergeTimeline, parseTimelineQuery, splitChange, type AuditEvent } from '../../lib/audit/timeline'

test('redact drops secret-looking fields at any depth', () => {
  const r = redact({ email: 'a@b.c', temporaryPassword: 'x', nested: { apiKey: 'k', otpCode: '1', ok: 1 }, list: [{ token: 't' }] }) as Record<string, unknown>
  assert.equal(r.email, 'a@b.c')
  assert.equal(r.temporaryPassword, '[redacted]')
  assert.deepEqual(r.nested, { apiKey: '[redacted]', otpCode: '[redacted]', ok: 1 })
  assert.deepEqual(r.list, [{ token: '[redacted]' }])
  assert.equal((redact('x'.repeat(600)) as string).length, 501)
})

test('diffFields lists only changed fields', () => {
  assert.deepEqual(diffFields({ role: 'EMPLOYEE', a: 1 }, { role: 'ADMIN', a: 1 }), [['role', 'EMPLOYEE', 'ADMIN']])
  assert.deepEqual(diffFields(null, { x: 1 }), [['x', undefined, 1]])
})

test('splitChange understands before/after and from/to shapes', () => {
  assert.deepEqual(splitChange({ before: { s: 'a' }, after: { s: 'b' } }), { before: { s: 'a' }, after: { s: 'b' } })
  assert.deepEqual(splitChange({ status: { from: 'proposed', to: 'approved' } }), { before: { status: 'proposed' }, after: { status: 'approved' } })
  assert.deepEqual(splitChange({ note: 'x' }), { before: null, after: { note: 'x' } })
  assert.deepEqual(splitChange(null), { before: null, after: null })
  // Rule history stores [old, new] pairs (seen on the sandbox, 9 Dec).
  assert.deepEqual(splitChange({ reviewStatus: ['approved', 'superseded'], by: 'u1' }), { before: { reviewStatus: 'approved' }, after: { reviewStatus: 'superseded', by: 'u1' } })
})

const ev = (id: string, at: string, source: AuditEvent['source'] = 'admin'): AuditEvent => ({ id, source, at, actorId: null, actorName: null, action: 'a', targetId: null, summary: '', before: null, after: null })

test('mergeTimeline: newest first across sources, cut to limit', () => {
  const m = mergeTimeline([[ev('a1', '2026-12-09T10:00:00.000Z'), ev('a2', '2026-12-01T10:00:00.000Z')], [ev('r1', '2026-12-05T10:00:00.000Z', 'registry')]], 2)
  assert.deepEqual(m.map((e) => e.id), ['a1', 'r1'])
})

test('parseTimelineQuery: unknown sources dropped, limit bounded, bad date ignored', () => {
  const q = parseTimelineQuery(new URLSearchParams('sources=admin,bogus&limit=999&before=notadate'))
  assert.deepEqual(q.sources, ['admin'])
  assert.equal(q.limit, 200)
  assert.equal(q.before, null)
  assert.equal(parseTimelineQuery(new URLSearchParams('')).sources.length, 6)
})

test('every admin write route records an audit entry', () => {
  for (const f of [
    'app/api/users/[userId]/route.ts', 'app/api/admin/users/[id]/reset-password/route.ts', 'app/api/admin/generate-user/route.ts',
    'app/api/admin/onboarding/approve/[userId]/route.ts', 'app/api/admin/onboarding/reject/[userId]/route.ts',
    'app/api/admin/roles/route.ts', 'app/api/admin/roles/[id]/route.ts', 'app/api/admin/privacy/erase/route.ts',
  ]) {
    const src = readFileSync(f, 'utf8')
    assert.match(src, /recordAdminAction\(/, `${f} has no audit entry`)
    assert.doesNotMatch(src.match(/recordAdminAction\([^\n]*/g)!.join('\n'), /temporaryPassword|newTempPassword|passwordHash/, `${f} passes a secret to the audit log`)
  }
})

test('audit SQL makes the table append-only', () => {
  const sql = readFileSync('prisma/manual/2026-12-09-admin-audit.sql', 'utf8')
  assert.match(sql, /BEFORE UPDATE OR DELETE ON public\."AdminAuditLog"/)
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
})

test('actorLabel: name, script label, or unknown id', () => {
  const names = new Map([['cmx0c8gyn001blkczma24b7g', 'Asha']])
  assert.equal(actorLabel('cmx0c8gyn001blkczma24b7g', names), 'Asha')
  assert.equal(actorLabel('proposer', names), 'script: proposer')
  assert.equal(actorLabel('cmx0c8gyn001blkczma24zzz', names), null)
  assert.equal(actorLabel(null, names), null)
})
