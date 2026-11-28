/**
 * Workspace: Files (NAS), Bylaws and Central codes, Drive/Mail/Meet/Contacts,
 * GitHub and the assistant. Without real Google accounts or the office NAS
 * these check the gates and that each answers cleanly when the outside system
 * is missing. With FORGE_LIVE_NAS=1 (server started with --live-nas) it also
 * runs read-only Files and Bylaws searches. Nothing here uploads, sends mail,
 * creates calendar events or starts a reindex.
 */
import { expect, test } from '@playwright/test'
import jwt from 'jsonwebtoken'

import { isSafeNasPath } from '../../../lib/nas/path'
import { as, call } from '../support/api'
import { LIVE_NAS, appEnv } from '../support/env'
import { fx } from '../support/fixtures'

test.describe('Files (NAS)', () => {
  test('a company without the NAS gets a clear refusal on every Files route', async () => {
    const s = await as('rig360', 'admin')
    for (const [m, path, body] of [
      ['GET', '/api/nas/list?server=x&path=/'],
      ['GET', '/api/nas/search?server=x&q=plan'],
      ['GET', '/api/nas/download?server=x&path=/a.pdf'],
      ['POST', '/api/nas/share', { server: 'x', path: '/a.pdf' }],
    ] as const) {
      const r = await call(s, m, path, body)
      expect([403, 503], `${m} ${path} -> ${r.status} ${r.error}`).toContain(r.status)
    }
  })

  test('servers endpoint answers even when the NAS is unreachable', async () => {
    const r = await call(await as('trijya', 'emp'), 'GET', '/api/nas/servers')
    expect(r.status).toBeLessThan(500)
  })

  test('the path rule: plain folders pass, climbing out of the share does not', () => {
    for (const ok of ['/', '/Projects', '/Projects/Villa A/plan v2.pdf', '/a..b/c', '/hindi नक्शा.pdf']) expect(isSafeNasPath(ok), ok).toBe(true)
    for (const bad of ['', 'Projects', '/../etc', '/a/../../b', '/a/./b', '/a\\..\\b', '/a\u0000b', '/' + 'x'.repeat(1001), 42]) expect(isSafeNasPath(bad), String(bad).slice(0, 30)).toBe(false)
  })

  test('paths that climb out of the share are refused before reaching the NAS', async () => {
    const s = await as('trijya', 'admin')
    for (const path of ['/../etc/passwd', '/Projects/../../secret', '..\\..\\windows', '/a/%2e%2e/%2e%2e/b']) {
      for (const route of ['/api/nas/list', '/api/nas/download']) {
        const r = await call(s, 'GET', `${route}?server=x&path=${encodeURIComponent(path)}`)
        expect([400, 403], `${route} ${path} -> ${r.status}`).toContain(r.status)
      }
      const share = await call(s, 'POST', '/api/nas/share', { server: 'x', path })
      expect([400, 403], `share ${path} -> ${share.status}`).toContain(share.status)
    }
  })

  test('a share link with a forged or missing token is refused', async () => {
    expect((await call(null, 'GET', '/api/nas/shared')).status).toBe(400)
    expect((await call(null, 'GET', '/api/nas/shared?token=abc.def.ghi')).status).toBe(403)
  })

  test('reindex is admin-only and the employee is refused before any work starts', async () => {
    const emp = await as('trijya', 'emp')
    expect((await call(emp, 'POST', '/api/nas/reindex', {})).status).toBe(403)
    expect((await call(emp, 'POST', '/api/nas/bylaws/reindex', {})).status).toBe(403)
  })

  test('without the NAS, searches say "not available" and never crash', async () => {
    test.skip(LIVE_NAS, 'covered by the live checks')
    const s = await as('trijya', 'emp')
    for (const path of ['/api/nas/bylaws/search', '/api/nas/content-search']) {
      expect([403, 503], path).toContain((await call(s, 'POST', path, { query: 'setback' })).status)
    }
  })

  test.describe('live, read-only', () => {
    test.skip(!LIVE_NAS, 'set FORGE_LIVE_NAS=1 and start the server with --live-nas')
    test('search inputs are bounded', async () => {
      const s = await as('trijya', 'emp')
      expect((await call(s, 'POST', '/api/nas/bylaws/search', { query: 'x'.repeat(1001) })).status).toBe(400)
      expect((await call(s, 'POST', '/api/nas/content-search', { query: 'x'.repeat(1001) })).status).toBe(400)
      expect((await call(s, 'POST', '/api/nas/bylaws/search', {})).status).toBe(400)
    })
    test('bylaws states and a search answer', async () => {
      const s = await as('trijya', 'emp')
      const states = await call(s, 'GET', '/api/nas/bylaws/states')
      expect(states.status).toBe(200)
      const r = await call(s, 'POST', '/api/nas/bylaws/search', { query: 'front setback for residential plot', limit: 5 }, { timeoutMs: 60_000 })
      expect(r.status).toBe(200)
    })
    test('file list of the first server', async () => {
      const s = await as('trijya', 'emp')
      const servers = await call(s, 'GET', '/api/nas/servers')
      test.skip(!servers.data?.reachable, 'NAS not reachable from here')
      const first = servers.data.servers[0]
      const r = await call(s, 'GET', `/api/nas/list?server=${encodeURIComponent(first.id ?? first.name ?? first)}&path=/`, undefined, { timeoutMs: 60_000 })
      expect(r.status).toBe(200)
    })
  })
})

test.describe('Google (Drive, Mail, Meet, Contacts) without a connected account', () => {
  test('each answers "connect Google first", never a crash', async () => {
    const s = await as('rig360', 'emp')
    const status = await call(s, 'GET', '/api/auth/google/status')
    expect(status.status).toBe(200)
    expect(status.data.connected).toBe(false)
    for (const [m, path, body] of [
      ['GET', '/api/google/drive/list'],
      ['GET', '/api/google/contacts/list'],
      ['GET', '/api/google/gmail/list'],
      ['GET', '/api/google/gmail/message?id=x'],
      ['POST', '/api/google/gmail/send', { to: 'nobody@example.invalid', body: 'never sent' }],
      ['POST', '/api/google/meet/schedule', { request: 'tomorrow 4pm with nobody' }],
    ] as const) {
      const r = await call(s, m, path, body)
      expect([400, 401, 403, 503], `${m} ${path} -> ${r.status} ${r.error}`).toContain(r.status)
    }
  })

  test('mail headers cannot be injected through To, Cc or Subject', async () => {
    const s = await as('rig360', 'emp')
    for (const body of [
      { to: 'a@example.invalid\r\nBcc: victim@example.invalid', body: 'x' },
      { to: 'a@example.invalid', cc: 'b@example.invalid\nBcc: victim@example.invalid', body: 'x' },
      { to: 'a@example.invalid', subject: 'Hi\r\nBcc: victim@example.invalid', body: 'x' },
    ]) {
      expect((await call(s, 'POST', '/api/google/gmail/send', body)).status, JSON.stringify(body).slice(0, 60)).toBe(400)
    }
  })

  test('the OAuth callback refuses a forged state, and a real state finished by another signed-in user', async () => {
    const forged = await call(await as('rig360', 'emp'), 'GET', '/api/auth/google/callback?code=x&state=forged')
    expect([302, 307]).toContain(forged.status)
    expect(forged.headers.get('location') ?? '').toMatch(/google=error/)
    const secret = appEnv('JWT_SECRET')
    test.skip(!secret, 'needs JWT_SECRET from FORGE_ENV_FILE to sign a state')
    const state = jwt.sign({ userId: fx('rig360').users.emp.id, purpose: 'google-oauth' }, secret!, { expiresIn: '10m' })
    for (const who of ['lead', null] as const) {
      const r = await call(who ? await as('rig360', who) : null, 'GET', `/api/auth/google/callback?code=x&state=${encodeURIComponent(state)}`)
      expect([302, 307]).toContain(r.status)
      expect(r.headers.get('location') ?? '', `finished by ${who ?? 'nobody'}`).toMatch(/google=error&reason=session|reason=session/)
    }
  })
})

test.describe('GitHub and the assistant', () => {
  test('GitHub repo names cannot walk to other owners', async () => {
    for (const repo of ['../../someone/else', 'a/b', 'x?y=1', '..']) {
      const r = await call(await as('rig360', 'emp'), 'GET', `/api/github/repo?repo=${encodeURIComponent(repo)}&view=issues`)
      expect(r.status, repo).toBe(400)
    }
  })

  test('assistant: bounded input, own conversations only', async () => {
    const s = await as('rig360', 'emp')
    expect((await call(s, 'POST', '/api/assistant/message', { content: '' })).status).toBeGreaterThanOrEqual(400)
    expect((await call(s, 'POST', '/api/assistant/message', { content: 'x'.repeat(4001) })).status).toBeGreaterThanOrEqual(400)
    const list = await call(s, 'GET', '/api/assistant/conversations')
    expect(list.status).toBe(200)
    expect((await call(s, 'GET', '/api/assistant/conversations/cl0nope00000000000000000')).status).toBe(404)
    expect((await call(s, 'POST', '/api/assistant/actions/execute', { action: 'gmail_send', args: {}, token: 'forged' })).status).toBeGreaterThanOrEqual(400)
  })

  test('cron jobs refuse a missing or wrong secret, in the header or the query', async () => {
    for (const job of ['daily-log-drafts', 'standup-digest', 'project-health', 'disappearing-cleanup', 'rag-retry', 'rag-stale-sweep', 'bylaws-sync']) {
      expect((await call(null, 'POST', `/api/cron/${job}`)).status, job).toBe(401)
      expect((await call(null, 'POST', `/api/cron/${job}`, undefined, { headers: { 'x-cron-secret': 'wrong-secret-value' } })).status, job).toBe(401)
      expect((await call(null, 'POST', `/api/cron/${job}?secret=wrong-secret-value`)).status, job).toBe(401)
    }
  })

  test('the WhatsApp webhook refuses an unsigned call', async () => {
    const r = await call(null, 'POST', '/api/whatsapp/incoming', { from: '+910000000000', text: 'hi' })
    expect([401, 503]).toContain(r.status)
  })
})
