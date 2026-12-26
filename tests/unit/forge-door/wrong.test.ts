// Plan step 39: the words that report a figure, one answer for every chat, and a
// notice only for a change that is new since the answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askDoor, type ChatDeps } from '../../../lib/rag/forge-door/chat'
import { tellOfChanges, type ChangedDeps, type Notice } from '../../../lib/rag/forge-door/changed'
import { openDoor } from '../../../lib/rag/forge-door/client'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { formatReply, plainAnswer } from '../../../lib/rag/forge-door/format'
import { parseReply } from '../../../lib/rag/forge-door/reply'
import type { StoredTurn } from '../../../lib/rag/forge-door/talk'
import { isWrongReport, REPORTED, type WrongReport } from '../../../lib/rag/forge-door/wrong'
import { ENV, fakeDoor, reply } from './fake-door'

test('the words that report a wrong figure, and words that do not', () => {
  for (const yes of ['this figure is wrong', 'That answer is not correct', 'wrong number!', 'jawab galat hai', 'यह जवाब गलत है']) assert.ok(isWrongReport(yes), yes)
  for (const no of ['what is wrong with the drainage', 'the figure for FAR please', 'x'.repeat(400)]) assert.ok(!isWrongReport(no), no)
})

test('a report after an answer of the engine reaches a person; without one it does nothing', async () => {
  const told: WrongReport[] = []
  const deps = (earlier: StoredTurn[]): ChatDeps => ({
    access: (org) => doorFor(org, ENV),
    foldersOf: async () => [],
    open: (access) => openDoor(access, fakeDoor().fetch),
    recent: async () => [{ role: 'USER', content: 'this figure is wrong', toolCalls: null }, ...earlier],
    report: async (r) => { told.push(r); return true },
  })
  const ask = (d: ChatDeps) => askDoor({ organizationId: 'org-a', user: { id: 'u-1' }, conversationId: 'c', question: 'this figure is wrong' }, d)
  const answer: StoredTurn = { role: 'ASSISTANT', content: 'Leave 3 m. [page](/api/forge-door/page?origin=law&piece=4)', toolCalls: null }
  assert.equal((await ask(deps([answer])))!.text, REPORTED)
  assert.match(told[0]!.about, /Leave 3 m/)
  assert.equal(await ask(deps([{ role: 'ASSISTANT', content: 'You have 2 tasks.', toolCalls: null }])), null)
  assert.equal(told.length, 1)
})

test('web, team chat and WhatsApp say the same sentences and figures', () => {
  const given = parseReply(reply({ text: 'Front set back is 3.00 m (see clause 4.2).', warnings: ['Changed in 2024.'] }))!
  const web = plainAnswer(formatReply(given))
  const phone = plainAnswer(formatReply(given, { style: 'plain', site: 'https://app.test' }))
  assert.equal(web.replace(/^- /gm, ''), phone.replace(/^- /gm, ''))
})

test('only a change that is new since the answer is told, and only once', async () => {
  const door = fakeDoor([], { '/v1/changed': () => new Response(JSON.stringify({ changes: [{ for: 41, piece: 90, clause: '4.2' }, { for: 41, piece: 91, clause: '4.2' }] }), { headers: { 'content-type': 'application/json' } }) })
  const sent: Notice[] = []
  const deps: ChangedDeps = {
    access: (org) => doorFor(org, ENV),
    open: (access) => openDoor(access, door.fetch),
    used: async () => [{ userId: 'u-1', rules: { pieces: [{ piece: 41, paper: 'Building Rules', page: 12 }], changes: [90] } }],
    told: async () => sent.map((n) => n.linkTo),
    tell: async (notices) => { sent.push(...notices) },
  }
  assert.equal(await tellOfChanges('org-a', deps), 1)
  assert.equal(await tellOfChanges('org-a', deps), 0)
  assert.equal(sent[0]!.linkTo, '/api/forge-door/page?origin=law&piece=91')
  assert.equal(await tellOfChanges('org-none', deps), 0)
})
