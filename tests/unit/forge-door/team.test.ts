// A team chat: everybody who reads along is named to the door, nobody from
// outside may read along, and office text never goes to another model later.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { doorFor } from '../../../lib/rag/forge-door/config'
import { openDoor } from '../../../lib/rag/forge-door/client'
import { askDoorInTeam, holdsOfficeText, othersIn, withoutMention, type TeamDeps, type TeamMember, type TeamMessage } from '../../../lib/rag/forge-door/team'
import { ENV, fakeDoor, QUESTION, reply, source, type FakeDoor } from './fake-door'

const person = (id: string, more: Partial<TeamMember> = {}): TeamMember => ({ id, isActive: true, isExternal: false, ...more })
const said = (senderId: string | null, content: string): TeamMessage => ({ kind: senderId ? 'USER' : 'FORGIE', content, senderId })
const Q = { organizationId: 'org-a', conversationId: 'c-1', userId: 'u-1', site: 'https://app.example' }

function deps(door: FakeDoor, members: TeamMember[], messages: TeamMessage[], env: Record<string, string | undefined> = ENV): TeamDeps {
  let t = 0
  return { access: (org) => doorFor(org, env), foldersOf: async () => [], open: (a) => openDoor(a, door.fetch), members: async () => members, messages: async () => messages, clock: { now: () => t, sleep: async (ms) => { t += ms } } }
}

test('everybody who reads the answer is named, the one who asks first', async () => {
  const door = fakeDoor()
  const got = await askDoorInTeam(Q, deps(door, [person('u-2'), person('u-1'), person('u-3', { isActive: false })], [said('u-1', `@Forgie ${QUESTION}`)]))
  assert.ok(got?.text.includes('Leave 3 m open in front.') && got.text.includes('https://app.example/api/forge-door/page?origin=law'))
  assert.deepEqual(door.seen[0]!.body.readers, [{ user: 'u-1', groups: ['staff'], shut: [] }, { user: 'u-2', groups: ['staff'], shut: [] }])
  assert.equal(door.seen[0]!.body.question, QUESTION)
})

test('somebody from outside, a stranger or too many readers: the door is not asked', async () => {
  for (const members of [[person('u-1'), person('client', { isExternal: true })], [person('u-2')], Array.from({ length: 31 }, (_, n) => person(`u-${n}`))]) {
    const door = fakeDoor()
    assert.equal(await askDoorInTeam(Q, deps(door, members, [said('u-1', `@Forgie ${QUESTION}`)])), null)
    assert.equal(door.seen.length, 0)
  }
  assert.equal(othersIn(Array.from({ length: 30 }, (_, n) => person(`u-${n}`)), 'u-1')?.length, 29)
})

test('switched off: nothing is read and nothing is asked', async () => {
  const door = fakeDoor()
  const d = deps(door, [person('u-1')], [said('u-1', QUESTION)], { ...ENV, FORGE_DOOR: undefined })
  d.messages = async () => { throw new Error('must not be read') }
  assert.equal(await askDoorInTeam(Q, d), null)
  assert.equal(door.seen.length, 0)
})

test('the question is the last message of the one who asks, and the turns before it go along', async () => {
  const door = fakeDoor()
  await askDoorInTeam(Q, deps(door, [person('u-1'), person('u-2')], [
    said('u-2', 'lunch?'), said('u-1', `@forgie, ${QUESTION}`), said(null, 'Leave 2 m.\n\nSources:\n1. Rules'), said('u-2', '@Forgie side setback in Dehradun?'),
  ]))
  assert.equal(door.seen[0]!.body.question, QUESTION)
  assert.deepEqual(door.seen[0]!.body.before, [{ question: 'side setback in Dehradun?', answer: 'Leave 2 m.' }])
})

test('an answer from office files is known again later, or not posted at all', async () => {
  const office = { state: 'done', steps: [], reply: reply({ parts: [{ text: 'The lobby is 40 sq m.', words: 'lobby 40', source: source({ origin: 'office' }), based_on: [] }] }) }
  const ask = (site?: string) => askDoorInTeam({ ...Q, site }, deps(fakeDoor([office]), [person('u-1')], [said('u-1', QUESTION)]))
  const got = await ask('https://app.example')
  assert.ok(got && holdsOfficeText(got.text))
  assert.equal(await ask(undefined), null)
  const law = await askDoorInTeam(Q, deps(fakeDoor(), [person('u-1')], [said('u-1', QUESTION)]))
  assert.equal(holdsOfficeText(law!.text), false)
})

test('the name of the bot is not part of the question', () => {
  assert.equal(withoutMention('@Forgie: how high may it be?'), 'how high may it be?')
  assert.equal(withoutMention('how high @forgie'), 'how high')
})
