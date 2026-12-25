import { test } from 'node:test'
import assert from 'node:assert/strict'

import { presenceChannelFor } from '../../lib/chat/presence-channel'
import { runWithOrg } from '../../lib/tenant-context'
import { readSeedLogin } from '../../scripts/lib/seed-login'

test('each company has its own online channel, and its name does not reveal the company', () => {
  const a = presenceChannelFor('firm-a', 'secret')
  assert.equal(a, presenceChannelFor('firm-a', 'secret'))
  assert.notEqual(a, presenceChannelFor('firm-b', 'secret'))
  assert.notEqual(a, presenceChannelFor('firm-a', 'other-secret'))
  assert.ok(!a.includes('firm-a'))
})

test('only the company that owns the WhatsApp account may manage it', async () => {
  process.env.WA_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.WA_BRIDGE_SECRET = 'x'
  process.env.WA_ORG_ID = 'firm-a'
  const { canManageWhatsAppAccount, isWhatsAppEnabled } = await import('../../lib/whatsapp/bridge')
  assert.equal(await runWithOrg('firm-a', () => canManageWhatsAppAccount()), true)
  assert.equal(await runWithOrg('firm-b', () => canManageWhatsAppAccount()), false)
  assert.equal(await runWithOrg('firm-b', () => isWhatsAppEnabled()), true)
})

test('seed scripts have no built-in login', () => {
  assert.throws(() => readSeedLogin({}, 'X'), /X_EMAIL/)
  assert.throws(() => readSeedLogin({ X_EMAIL: 'a@b.co' }, 'X'), /X_PASSWORD/)
  assert.throws(() => readSeedLogin({ X_EMAIL: 'a@b.co', X_PASSWORD: 'short' }, 'X'), /at least 12/)
  const password = 'x'.repeat(12)
  assert.deepEqual(readSeedLogin({ X_EMAIL: ' A@B.co ', X_PASSWORD: password }, 'X'), { email: 'a@b.co', password })
})
