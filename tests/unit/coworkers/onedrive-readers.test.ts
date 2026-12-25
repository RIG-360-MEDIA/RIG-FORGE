// Who else can read a folder, out of the answers learn.microsoft.com shows for its rights.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readersOf } from '../../../lib/coworkers/onedrive-readers'

const at = { account: 'asha@studio.example', shared: false, library: false, more: false }
const person = (name: string, login: string, roles = ['write']) => ({ roles, grantedToV2: { user: { id: '1', displayName: name }, siteUser: { id: '2', displayName: name, loginName: `i:0#.f|membership|${login}` } } })
const me = person('Asha', 'asha@studio.example', ['owner'])
const group = (name: string, loginName = name) => ({ roles: ['write'], grantedToV2: { siteGroup: { id: '3', displayName: name, loginName } } })

test('only the person themselves', () => assert.deepEqual(readersOf([me], at), { outside: false, says: null }))
test('people and groups of the firm are named, and nothing leaves the firm', () => {
  assert.deepEqual(readersOf([me, person('Ravi', 'ravi@studio.example'), group('Baner Members')], at), { outside: false, says: 'Others can read this: Ravi, Baner Members.' })
})
test('a guest, another firm, an invitation, everybody, or anybody with a link is outside', () => {
  const outside: Array<[string, Record<string, unknown>]> = [
    // A guest has a sign-in name of the firm that invited them.
    ['Kim', person('Kim', 'kim_build.example#ext#@studio.example')], ['Kim', person('Kim', 'urn:spo:guest#kim@build.example')], ['Kim', person('Kim', 'kim@build.example')],
    ['kim@build.example', { roles: ['read'], invitation: { email: 'kim@build.example' } }], ['Everyone', group('Everyone', 'c:0(.s|true')],
    ['anybody who has the link', { roles: ['read'], link: { type: 'view', scope: 'anonymous' } }], ['anybody who has the link', { roles: ['read'], link: { type: 'view' } }],
    ['everybody in the company who has the link', { roles: ['read'], link: { type: 'edit', scope: 'organization' } }],
    ['Kim', { roles: ['read'], link: { scope: 'users' }, grantedToIdentitiesV2: [{ user: { displayName: 'Kim', email: 'kim@build.example' } }] }],
    ['Kim', { roles: ['read'], grantedTo: { user: { displayName: 'Kim', email: 'kim@build.example' } } }],
  ]
  for (const [name, r] of outside) assert.deepEqual(readersOf([me, r], at), { outside: true, says: `People outside your company may read this: ${name}.` }, JSON.stringify(r))
})
test('a guest is not hidden behind somebody of the firm, or the person, with the same name', () => {
  assert.equal(readersOf([me, person('Ravi', 'ravi@studio.example'), person('Ravi', 'ravi@build.example')], at).outside, true)
  assert.equal(readersOf([me, person('Ravi', 'ravi@build.example'), person('Ravi', 'ravi@studio.example')], at).outside, true)
  assert.equal(readersOf([me, person('Asha', 'asha@build.example')], at).outside, true)
})
test('what Microsoft does not show counts as outside', () => {
  const unknown = { outside: true, says: 'Others may be able to read this. Microsoft does not say who.' }
  for (const o of [{ shared: true }, { library: true }, { more: true }]) assert.deepEqual(readersOf([], { ...at, ...o }), unknown)
  // Shared by a colleague: only the own right is shown.
  assert.deepEqual(readersOf([person('Asha', 'asha@studio.example')], at), unknown)
  assert.equal(readersOf([me], { ...at, account: null }).outside, true)
  assert.deepEqual(readersOf([group('Baner Members')], { ...at, library: true }), { outside: false, says: 'Others can read this: Baner Members. Microsoft may not show everybody.' })
})
test('a link that opens nothing new is no link; hidden letters go and long lists end', () => {
  assert.deepEqual(readersOf([me, { roles: ['read'], link: { scope: 'existingAccess' } }], at), { outside: false, says: null })
  const says = readersOf([me, ...Array.from({ length: 12 }, (_, i) => person(`P\u202e${i}`, `p${i}@studio.example`))], at).says!
  assert.match(says, /P0, P1, .* and 4 more\.$/)
})
