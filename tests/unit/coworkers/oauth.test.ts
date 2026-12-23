// The rules of signing in to a tool server, one by one.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { authFor, challengeOf, checkServer, clientDocument, forThisServer, issuerPlaces, madeForAnother, resourceOf, resourcePlaces, safeAddress, scopeFor, SignInFault, signInAddress, type SignInServer } from '../../../lib/coworkers/oauth'

const S: SignInServer = { issuer: 'https://a.example', authorization_endpoint: 'https://a.example/go?x=1&state=old', token_endpoint: 'https://a.example/t', code_challenge_methods_supported: ['S256'] }

test('what stands in the refusal is read, quoted or not, and only for Bearer', () => {
  assert.deepEqual(challengeOf('Basic realm="x", Bearer error="insufficient_scope", scope="a b", resource_metadata=https://t.example/x'), { metadata: 'https://t.example/x', scope: 'a b', error: 'insufficient_scope' })
  assert.deepEqual(challengeOf('Bearer scope="a \\"b\\""').scope, 'a "b"')
  assert.deepEqual(challengeOf('Basic scope="a"'), { metadata: null, scope: null, error: null })
  assert.deepEqual(challengeOf(null).metadata, null)
  const began = Date.now()
  challengeOf(`Bearer scope="${'\\'.repeat(200_000)}`)
  assert.ok(Date.now() - began < 1000, 'a hostile header does not hold it up')
})

test('where to look: the place it names itself, else the two known ones; for a sign-in server the order of the standard', () => {
  assert.deepEqual(resourcePlaces('https://t.example/a/mcp/', null), ['https://t.example/.well-known/oauth-protected-resource/a/mcp', 'https://t.example/.well-known/oauth-protected-resource'])
  assert.deepEqual(resourcePlaces('https://t.example', null).length, 1)
  assert.throws(() => resourcePlaces('https://t.example/mcp', 'https://t.example.evil.example/x'), SignInFault)
  assert.throws(() => resourcePlaces('https://t.example/mcp', 'http://t.example/x'), SignInFault)
  assert.deepEqual(issuerPlaces('https://a.example/t1'), ['https://a.example/.well-known/oauth-authorization-server/t1', 'https://a.example/.well-known/openid-configuration/t1', 'https://a.example/t1/.well-known/openid-configuration'])
  assert.deepEqual(issuerPlaces('https://a.example/').length, 2)
  assert.throws(() => issuerPlaces('https://a.example/?x=1'), SignInFault)
})

test('a document counts for this server only', () => {
  for (const ok of ['https://t.example/a/mcp', 'https://t.example/a', 'https://t.example', 'https://t.example/']) assert.ok(forThisServer('https://t.example/a/mcp', ok), ok)
  for (const no of ['https://t.example/a/m', 'https://t.example/a/mcp/x', 'https://u.example/a/mcp', 'http://t.example/a/mcp', 'https://t.example:444/a/mcp', 'x', 'https://t.example/a/mcp#y']) assert.ok(!forThisServer('https://t.example/a/mcp', no), no)
  assert.equal(resourceOf('https://t.example/'), 'https://t.example')
  assert.equal(resourceOf('https://T.example/mcp'), 'https://t.example/mcp')
})

test('addresses: only secure ones without anything hidden in them', () => {
  for (const no of ['http://a.example', 'javascript:1', 'https://u@a.example', 'https://a.example/#x', 'https://a.example/\u200b', '', 'https://']) assert.equal(safeAddress(no), null, no)
  assert.equal(safeAddress('https://a.example/x?y=1')?.host, 'a.example')
})

test('the server must be the one that was named, letter for letter', () => {
  assert.equal(checkServer(S, 'https://a.example').token_endpoint, 'https://a.example/t')
  assert.throws(() => checkServer(S, 'https://a.example/'), (e: SignInFault) => e.why === 'sign-in-other-place')
  assert.throws(() => checkServer({ ...S, revocation_endpoint: 'ftp://x' }, S.issuer), (e: SignInFault) => e.why === 'sign-in-not-safe')
  assert.throws(() => checkServer({ issuer: S.issuer }, S.issuer), (e: SignInFault) => e.why === 'sign-in-not-answering')
})

test('rights: what is asked for now, with the earlier ones, never lost and never doubled', () => {
  const o = { asked: null, known: ['a', 'b'], before: [], server: S }
  assert.equal(scopeFor(o), 'a b')
  assert.equal(scopeFor({ ...o, asked: 'c' }), 'c')
  assert.equal(scopeFor({ ...o, asked: 'c', before: ['a c', null, 'd'] }), 'c a d')
  assert.equal(scopeFor({ ...o, server: { ...S, scopes_supported: ['offline_access'] } }), 'a b offline_access')
  assert.equal(scopeFor({ ...o, known: null, server: { ...S, scopes_supported: ['offline_access'] } }), null)
})

test('the address holds our own values, whatever the server put in its own', () => {
  const p = new URL(signInAddress({ server: S, clientId: 'c&d', redirectUri: 'https://f.example/r', scope: null, state: 'new', challenge: 'ch', resource: 'https://t.example' })).searchParams
  assert.deepEqual([p.getAll('state'), p.get('x'), p.get('client_id'), p.has('scope')], [['new'], '1', 'c&d', false])
})

test('how Forge proves itself follows what the server can do', () => {
  assert.equal(authFor(null, 'client_secret_basic', S), 'none')
  assert.equal(authFor('s', null, S), 'client_secret_basic')
  assert.equal(authFor('s', null, { ...S, token_endpoint_auth_methods_supported: ['client_secret_post'] }), 'client_secret_post')
  assert.equal(authFor('s', 'client_secret_post', S), 'client_secret_post')
})

test('a key that says it is for another place is noticed; one that says nothing is not guessed about', () => {
  const jwt = (body: unknown): string => `x.${Buffer.from(JSON.stringify(body)).toString('base64url')}.y`
  assert.ok(madeForAnother(jwt({ aud: 'https://bank.example' }), 'https://t.example/mcp'))
  for (const fine of [jwt({ aud: ['https://bank.example', 'https://t.example'] }), jwt({ aud: 'forge' }), jwt({}), jwt(null), 'opaque', 'a.b.c']) assert.ok(!madeForAnother(fine, 'https://t.example/mcp'), fine)
})

test('what others may read about Forge holds nothing but its name and its return address', () => {
  assert.deepEqual(clientDocument('https://f.example'), { client_id: 'https://f.example/api/coworkers/tools/client', client_name: 'RIG Forge', client_uri: 'https://f.example', redirect_uris: ['https://f.example/api/coworkers/tools/signed-in'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'web' })
})
