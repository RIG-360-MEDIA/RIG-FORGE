// The new ways into the app: nothing without a session or a signature, and
// nothing at all while the switch is off.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { handleFacts, type Deps } from '../../../lib/rag/forge-door/facts/handle'
import { Gate, FACTS_PATH } from '../../../lib/rag/forge-door/facts/protocol'
import { grantSecret, makeGrant, readGrant } from '../../../lib/rag/forge-door/facts/grant'
import { signedHeaders } from '../../../lib/rag/forge-door/sign'
import { ENV } from './fake-door'

const env = { ...ENV, JWT_SECRET: 'test-only-secret-of-32-characters!' }
const deps: Deps = { env, gate: new Gate(), uses: new Map(), now: () => new Date() }
const post = (body: string, headers: Record<string, string>, using: Deps = deps) =>
  handleFacts(new Request(`https://app.test${FACTS_PATH}`, { method: 'POST', headers, body }), using)

test('facts: not there while off; nobody without the signature; nothing without a grant of the app', async () => {
  const body = JSON.stringify({ ask: 1, args: { text: 'projects' } })
  assert.equal((await post(body, {}, { ...deps, env: { ...env, FORGE_DOOR: 'off' } })).status, 404)
  assert.equal((await post(body, {})).status, 401)
  assert.equal((await post(body, signedHeaders('some-other-key-of-the-test', 'firm_one', FACTS_PATH, body))).status, 401)
  assert.equal((await post(body, signedHeaders('key-of-firm-one-for-tests', 'firm_one', '/v1/start', body))).status, 401)
  assert.equal((await post(body, signedHeaders('key-of-firm-one-for-tests', 'firm_one', FACTS_PATH, body))).status, 403)
  assert.equal((await post('x'.repeat(40_000), {})).status, 413)
})

test('a grant that was changed, or signed with the engine\'s key, is worth nothing', () => {
  const secret = grantSecret(env)!
  const grant = makeGrant(secret, { firm: 'firm_one', org: 'org-a', readers: ['u-1'], asks: [1], private: true })
  assert.equal(readGrant(secret, grant)!.readers[0], 'u-1')
  const [body, sign] = grant.split('.')
  const changed = Buffer.from(Buffer.from(body!, 'base64url').toString().replace('u-1', 'u-2')).toString('base64url')
  assert.equal(readGrant(secret, `${changed}.${sign}`), null)
  assert.equal(readGrant(secret, `${grant}.x`), null)
  assert.equal(readGrant(secret, makeGrant('key-of-firm-one-for-tests', { firm: 'firm_one', org: 'org-a', readers: ['u-1'], asks: [1], private: true })), null)
  assert.equal(grantSecret({}), null)
})
