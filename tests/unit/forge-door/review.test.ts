// The faults of the safety review, each held by a test: private things never in a
// team chat, nothing of mail or calendar passed on or kept, sizes and times bounded.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askDoor, type ChatDeps } from '../../../lib/rag/forge-door/chat'
import { openDoor } from '../../../lib/rag/forge-door/client'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { linesOf } from '../../../lib/rag/forge-door/export/pdf'
import { allowedAsks, privateIn } from '../../../lib/rag/forge-door/facts/asks'
import { handleFacts } from '../../../lib/rag/forge-door/facts/handle'
import { Gate } from '../../../lib/rag/forge-door/facts/protocol'
import { formatReply } from '../../../lib/rag/forge-door/format'
import { parseReply } from '../../../lib/rag/forge-door/reply'
import type { StoredTurn } from '../../../lib/rag/forge-door/talk'
import { askDoorInTeam, PRIVATE_ONLY, type TeamDeps, type TeamMember } from '../../../lib/rag/forge-door/team'
import type { WrongReport } from '../../../lib/rag/forge-door/wrong'
import { ENV, fakeDoor, reply } from './fake-door'

const MAIL = { from: 'mail', title: 'The newest 1 email in your inbox:', total: 1, rows: [{ text: 'Bank: your secret code', link: '/dashboard/assistant' }], at: '2026-06-10T06:00:00Z' }
const mailReply = reply({ text: 'This is what Forge shows right now.', parts: [], note: '', facts: [MAIL] })

test('an answer with mail or calendar facts arrives', () => {
  assert.equal(parseReply(mailReply)?.facts[0]!.from, 'mail')
  assert.equal(parseReply(reply({ facts: [{ ...MAIL, from: 'calendar' }] }))?.facts[0]!.from, 'calendar')
})

test('a team chat is told to ask in private, and neither the door nor the old tools get the question', async () => {
  for (const question of ['any unread mail?', 'what meetings do I have today', 'am I free tomorrow', 'how much payment is outstanding', 'fee received from the Lake Villa client', 'मेरी मीटिंग कब है', 'show my inbox']) {
    for (const members of [[{ id: 'u-1', isActive: true, isExternal: false }], [{ id: 'u-1', isActive: true, isExternal: false }, { id: 'x', isActive: true, isExternal: true }]] as TeamMember[][]) {
      const door = fakeDoor()
      const deps: TeamDeps = { access: (org) => doorFor(org, ENV), foldersOf: async () => [], open: (a) => openDoor(a, door.fetch), members: async () => members, messages: async () => [{ kind: 'USER', content: `@Forgie ${question}`, senderId: 'u-1' }] }
      assert.equal((await askDoorInTeam({ organizationId: 'org-a', conversationId: 'c', userId: 'u-1' }, deps))?.text, PRIVATE_ONLY, question)
      assert.equal(door.seen.length, 0)
    }
  }
  for (const question of ['what is the fee for building plan sanction', 'find the minutes of the meeting', 'how many tasks are late']) assert.equal(privateIn(question).size, 0, question)
})

test('the slip allows mail, calendar and payments only in private and only when asked for', () => {
  assert.deepEqual(allowedAsks('how many tasks are late', true), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(allowedAsks('any unread mail', true), [1, 2, 3, 4, 5, 6, 9])
  assert.deepEqual(allowedAsks('meetings today', true), [1, 2, 3, 4, 5, 6, 8])
  assert.deepEqual(allowedAsks('unread mail and meetings and payments', false), [1, 2, 3, 4, 5])
})

test('a report about a list of the app carries the question only; about mail nothing', async () => {
  const told: WrongReport[] = []
  const run = async (answer: string) => {
    const earlier: StoredTurn[] = [{ role: 'ASSISTANT', content: answer, toolCalls: [{ name: 'forge_app_facts', args: { query: 'q', door: { answer: null, asked: false, place: null } } }] }, { role: 'USER', content: 'the question before', toolCalls: null }]
    const deps: ChatDeps = { access: (org) => doorFor(org, ENV), foldersOf: async () => [], open: (a) => openDoor(a, fakeDoor().fetch), recent: async () => [{ role: 'USER', content: 'this figure is wrong', toolCalls: null }, ...earlier], report: async (r) => { told.push(r); return true } }
    return (await askDoor({ organizationId: 'org-a', user: { id: 'u-1' }, conversationId: 'c', question: 'this figure is wrong' }, deps))!.text
  }
  await run('2 late tasks of Asha.\n\nSecret title\n\nFrom Forge tasks, today.')
  assert.equal(told[0]!.about, 'this figure is wrong | the question was: the question before')
  assert.match(await run('Your newest mail.\n\nFrom Forge mail, today.'), /pass nothing on/)
  assert.match(await run('1 event.\n\nFrom Forge calendar, today.'), /pass nothing on/)
  assert.equal(told.length, 1)
})

test('mail and calendar rows are shown but not kept in the chat history', async () => {
  const given = parseReply(mailReply)!
  assert.match(formatReply(given), /secret code/)
  assert.doesNotMatch(formatReply(given, { keep: true }), /secret code/)
  assert.match(formatReply(given, { keep: true }), /From Forge mail/)
  const deps: ChatDeps = { access: (org) => doorFor(org, ENV), foldersOf: async () => [], open: (a) => openDoor(a, fakeDoor([{ state: 'done', steps: [], reply: mailReply }]).fetch), recent: async () => [{ role: 'USER', content: 'x', toolCalls: null }] }
  const got = (await askDoor({ organizationId: 'org-a', user: { id: 'u-1' }, conversationId: 'c', question: 'any unread mail?' }, deps))!
  assert.match(got.text, /secret code/)
  assert.ok(got.kept && !got.kept.includes('secret code'))
})

test('the PDF takes at most 300 lines and no line of brackets can stall it', () => {
  const started = Date.now()
  const lines = linesOf(Array.from({ length: 2000 }, () => '['.repeat(2000)).join('\n'), 'https://app.test')
  assert.ok(lines.length <= 300)
  assert.ok(Date.now() - started < 1000)
})

test('too much is refused while it is being read, before the signature', async () => {
  let pulled = 0
  const body = new ReadableStream({ pull(c) { pulled++; if (pulled > 200) c.close(); else c.enqueue(new Uint8Array(4096)) } })
  const res = await handleFacts(new Request('https://app.test/api/forge-door/facts', { method: 'POST', body, duplex: 'half' } as RequestInit), { env: ENV, gate: new Gate(), uses: new Map(), now: () => new Date() })
  assert.equal(res.status, 413)
  assert.ok(pulled < 20, `${pulled} pieces were read`)
})
