/**
 * Messages (native chat): DMs, groups, sending, editing, deleting, reactions,
 * stars, pins, polls, blocking, membership rules and limits.
 * Forgie is never mentioned, so no AI call is made.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { closeDb, db } from '../support/db'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
const ORG = 'rig360' as const

async function group(memberWho: Array<'emp' | 'lead' | 'outsider'> = ['emp']) {
  const r = await call(await as(ORG, 'admin'), 'POST', '/api/chat/conversations', { type: 'GROUP', title: tag('group'), memberIds: memberWho.map((w) => fx(ORG).users[w].id) })
  expect(r.status, r.error ?? '').toBe(200)
  return r.data.conversation.id as string
}
const send = async (who: 'admin' | 'emp' | 'lead' | 'outsider', convo: string, content: string) =>
  call(await as(ORG, who), 'POST', `/api/chat/conversations/${convo}/messages`, { content })

test.describe('conversations', () => {
  test('a DM is created once even when opened twice at the same moment', async () => {
    const s = await as(ORG, 'lead')
    const res = await Promise.all([1, 2, 3].map(() => call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: fx(ORG).users.outsider.id })))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(res.map((r) => r.data.conversation.id)).size).toBe(1)
  })

  test('DM validation: yourself, missing, unknown and deactivated users', async () => {
    const s = await as(ORG, 'lead')
    expect((await call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: fx(ORG).users.lead.id })).status).toBe(400)
    expect((await call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT' })).status).toBe(400)
    const unknown = await call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: 'cl0nobody000000000000000' })
    expect(unknown.status).toBe(400)
    expect(unknown.error ?? '', 'no database internals in errors').not.toMatch(/prisma|foreign key|constraint|invocation/i)
    expect((await call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: fx(ORG).users.inactive.id })).status).toBe(400)
    expect((await call(s, 'POST', '/api/chat/conversations', { type: 'GROUP', title: 'x'.repeat(101), memberIds: [fx(ORG).users.emp.id] })).status).toBe(400)
    expect((await call(s, 'POST', '/api/chat/conversations', { type: 'WHATEVER' })).status).toBe(400)
  })

  test('leaving: a DM cannot be left (it would lock you out); a group owner hands over ownership', async () => {
    const lead = await as(ORG, 'lead')
    const dm = await call(lead, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: fx(ORG).users.emp.id })
    expect((await call(lead, 'POST', `/api/chat/conversations/${dm.data.conversation.id}/leave`)).status).toBe(400)
    const again = await call(lead, 'GET', `/api/chat/conversations/${dm.data.conversation.id}/messages`)
    expect(again.status, 'DM still readable after trying to leave').toBe(200)

    const g = await group(['emp', 'lead'])
    const admin = await as(ORG, 'admin')
    expect((await call(admin, 'POST', `/api/chat/conversations/${g}/leave`)).status).toBe(200)
    const owners = await db().conversationMember.count({ where: { conversationId: g, role: 'OWNER' } })
    expect(owners, 'group keeps exactly one owner').toBe(1)
  })
})

test.describe('messages', () => {
  test('send, read, edit own within the window, delete for everyone', async () => {
    const g = await group(['emp'])
    const m = await send('emp', g, 'hello team')
    expect(m.status).toBe(200)
    const list = await call(await as(ORG, 'admin'), 'GET', `/api/chat/conversations/${g}/messages`)
    expect(list.data.messages.some((x: { id: string }) => x.id === m.data.message.id)).toBe(true)
    const emp = await as(ORG, 'emp')
    expect((await call(await as(ORG, 'admin'), 'PATCH', `/api/chat/messages/${m.data.message.id}`, { content: 'not yours' })).status).toBe(403)
    expect((await call(emp, 'PATCH', `/api/chat/messages/${m.data.message.id}`, { content: 'hello team (edited)' })).status).toBe(200)
    expect((await call(await as(ORG, 'admin'), 'DELETE', `/api/chat/messages/${m.data.message.id}`)).status).toBeGreaterThanOrEqual(400)
    expect((await call(emp, 'DELETE', `/api/chat/messages/${m.data.message.id}`)).status).toBe(200)
  })

  test('script in a message is stored as text and comes back as text', async () => {
    const g = await group(['emp'])
    const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>'
    const m = await send('emp', g, payload)
    expect(m.status).toBe(200)
    expect(m.data.message.content).toBe(payload)
  })

  test('limits: empty and oversized messages are refused; a bad page size is not a crash', async () => {
    const g = await group(['emp'])
    expect((await send('emp', g, '   ')).status).toBe(400)
    expect((await send('emp', g, 'x'.repeat(10_001))).status).toBe(400)
    const emp = await as(ORG, 'emp')
    for (const q of ['limit=abc', 'limit=-1', 'limit=100000', 'before=not-a-date']) {
      expect((await call(emp, 'GET', `/api/chat/conversations/${g}/messages?${q}`)).status, q).toBeLessThan(500)
    }
  })

  test('non-members cannot read, send, search, react or star', async () => {
    const g = await group(['emp'])
    const m = await send('emp', g, 'members only')
    const out = await as(ORG, 'outsider')
    expect((await call(out, 'GET', `/api/chat/conversations/${g}/messages`)).status).toBe(403)
    expect((await send('outsider', g, 'let me in')).status).toBe(403)
    expect((await call(out, 'GET', `/api/chat/conversations/${g}/search?q=members`)).status).toBe(403)
    expect((await call(out, 'POST', `/api/chat/messages/${m.data.message.id}/reactions`, { emoji: '+1' })).status).toBe(403)
    expect((await call(out, 'POST', `/api/chat/messages/${m.data.message.id}/star`)).status).toBe(403)
    expect((await call(out, 'POST', `/api/chat/messages/${m.data.message.id}/pin`, { pin: true })).status).toBe(403)
    expect((await call(out, 'POST', `/api/chat/conversations/${g}/members`, { userIds: [fx(ORG).users.outsider.id] })).status).toBe(403)
  })

  test('a reply must quote a message from the same conversation', async () => {
    const a = await group(['emp'])
    const b = await group(['emp'])
    const m = await send('emp', a, 'original')
    const r = await call(await as(ORG, 'emp'), 'POST', `/api/chat/conversations/${b}/messages`, { content: 'reply', replyToId: m.data.message.id })
    expect([400, 403]).toContain(r.status)
  })

  test('reactions toggle; stars list; polls take votes', async () => {
    const g = await group(['emp', 'lead'])
    const m = await send('emp', g, 'react to me')
    const lead = await as(ORG, 'lead')
    expect((await call(lead, 'POST', `/api/chat/messages/${m.data.message.id}/reactions`, { emoji: 'ok' })).status).toBe(200)
    expect((await call(lead, 'POST', `/api/chat/messages/${m.data.message.id}/reactions`, { emoji: 'ok' })).status).toBe(200)
    expect(await db().messageReaction.count({ where: { messageId: m.data.message.id } })).toBe(0)
    expect((await call(lead, 'POST', `/api/chat/messages/${m.data.message.id}/star`)).status).toBe(200)
    const starred = await call(lead, 'GET', '/api/chat/starred')
    expect(JSON.stringify(starred.data)).toContain(m.data.message.id)
    const poll = await call(lead, 'POST', `/api/chat/conversations/${g}/poll`, { question: 'Site visit day?', options: ['Mon', 'Tue'] })
    expect(poll.status).toBe(200)
    expect((await call(lead, 'POST', `/api/chat/conversations/${g}/poll`, { question: 'One option?', options: ['only'] })).status).toBe(400)
    expect((await call(lead, 'POST', `/api/chat/conversations/${g}/poll`, { question: 'x'.repeat(1001), options: ['a', 'b'] })).status).toBe(400)
  })

  test('concurrent poll votes are all counted', async () => {
    const g = await group(['emp', 'lead'])
    const admin = await as(ORG, 'admin')
    await call(admin, 'POST', `/api/chat/conversations/${g}/poll`, { question: tag('vote'), options: ['A', 'B'] })
    const msg = await db().chatMessage.findFirst({ where: { conversationId: g, type: 'POLL' }, orderBy: { createdAt: 'desc' } })
    expect(msg).not.toBeNull()
    const optionId = (msg!.poll as { options: Array<{ id: string }> }).options[0].id
    const voters = ['admin', 'emp', 'lead'] as const
    const sessions = await Promise.all(voters.map((w) => as(ORG, w)))
    const res = await Promise.all(sessions.map((s) => call(s, 'POST', `/api/chat/messages/${msg!.id}/vote`, { optionId })))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
    const after = await db().chatMessage.findUnique({ where: { id: msg!.id } })
    const votes = (after!.poll as { votes: Record<string, string[]> }).votes[optionId] ?? []
    expect(votes.sort(), 'every concurrent vote is kept').toEqual(voters.map((w) => fx(ORG).users[w].id).sort())
  })

  test('blocking stops DMs both ways', async () => {
    const emp = await as(ORG, 'emp')
    const out = await as(ORG, 'outsider')
    const dm = await call(emp, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: fx(ORG).users.outsider.id })
    expect((await call(emp, 'POST', `/api/chat/users/${fx(ORG).users.outsider.id}/block`, {})).status).toBe(200)
    try {
      expect((await call(out, 'POST', `/api/chat/conversations/${dm.data.conversation.id}/messages`, { content: 'hello?' })).status).toBeGreaterThanOrEqual(400)
      expect((await call(emp, 'POST', `/api/chat/conversations/${dm.data.conversation.id}/messages`, { content: 'hello?' })).status).toBeGreaterThanOrEqual(400)
    } finally {
      await call(emp, 'POST', `/api/chat/users/${fx(ORG).users.outsider.id}/block`, { block: false })
    }
    expect((await call(emp, 'POST', `/api/chat/users/${fx(ORG).users.emp.id}/block`, {})).status).toBe(400)
  })
})

test.describe('groups', () => {
  test('only group admins rename, add or remove; the owner cannot be removed', async () => {
    const g = await group(['emp', 'lead'])
    const emp = await as(ORG, 'emp')
    expect((await call(emp, 'PATCH', `/api/chat/conversations/${g}`, { title: 'hijacked' })).status).toBe(403)
    expect((await call(emp, 'POST', `/api/chat/conversations/${g}/members`, { userIds: [fx(ORG).users.outsider.id] })).status).toBe(403)
    const admin = await as(ORG, 'admin')
    expect((await call(admin, 'POST', `/api/chat/conversations/${g}/members`, { userIds: [fx(ORG).users.outsider.id] })).status).toBe(200)
    expect((await call(admin, 'POST', `/api/chat/conversations/${g}/members`, { userIds: [fx('trijya').users.emp.id] })).status, 'cannot add another company').toBe(400)
    expect((await call(admin, 'PATCH', `/api/chat/conversations/${g}/members`, { userId: fx(ORG).users.lead.id, role: 'ADMIN' })).status).toBe(200)
    const lead = await as(ORG, 'lead')
    const del = await call(lead, 'DELETE', `/api/chat/conversations/${g}/members`, { userId: fx(ORG).users.admin.id })
    expect(del.status, 'owner cannot be removed').toBeGreaterThanOrEqual(400)
  })

  test('group photo: a non-admin is refused before anything is uploaded', async () => {
    const g = await group(['emp'])
    const fd = new FormData()
    fd.append('file', new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }))
    const r = await call(await as(ORG, 'emp'), 'POST', `/api/chat/conversations/${g}/image`, undefined, { raw: fd })
    expect(r.status).toBe(403)
  })

  test('group photo URL and wallpaper must be safe values', async () => {
    const g = await group(['emp'])
    const admin = await as(ORG, 'admin')
    expect((await call(admin, 'PATCH', `/api/chat/conversations/${g}`, { imageUrl: 'javascript:alert(1)' })).status).toBe(400)
    expect((await call(admin, 'POST', `/api/chat/conversations/${g}/settings`, { wallpaper: 'x'.repeat(5000) })).status).toBe(400)
  })

  test('media keys cannot escape the conversation folder', async () => {
    const g = await group(['emp'])
    const emp = await as(ORG, 'emp')
    for (const key of [`messages/${g}/../other/x.png`, `messages/${g}/%2e%2e/x.png`, `messages/other/x.png`]) {
      const r = await call(emp, 'POST', `/api/chat/conversations/${g}/media`, { key, fileName: 'x.png', contentType: 'image/png', fileSize: 10 })
      expect(r.status, key).toBe(400)
    }
    const proxy = await call(emp, 'GET', `/api/chat/media/messages/${fx(ORG).project.id}/x.png`)
    expect([403, 404]).toContain(proxy.status)
  })

  test('invite link: create, join, revoke', async () => {
    const g = await group(['emp'])
    const admin = await as(ORG, 'admin')
    const inv = await call(admin, 'POST', `/api/chat/conversations/${g}/invite`, { action: 'create' })
    expect(inv.status).toBe(200)
    const out = await as(ORG, 'outsider')
    expect((await call(out, 'POST', '/api/chat/invite/join', { token: inv.data.inviteToken })).status).toBe(200)
    await call(admin, 'POST', `/api/chat/conversations/${g}/invite`, { action: 'revoke' })
    expect((await call(await as(ORG, 'spare'), 'POST', '/api/chat/invite/join', { token: inv.data.inviteToken })).status).toBe(404)
    const xorg = await call(await as('trijya', 'emp'), 'POST', '/api/chat/invite/join', { token: inv.data.inviteToken })
    expect(xorg.status).toBe(404)
  })
})
