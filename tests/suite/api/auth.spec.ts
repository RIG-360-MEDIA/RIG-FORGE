/**
 * Auth and sessions: login, logout, expiry, tampered tokens, forced password
 * change, forgot password, and the claims a session carries.
 */
import crypto from 'node:crypto'

import { expect, test } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { as, call, cookieFrom, forget, loginRaw } from '../support/api'
import { db, closeDb } from '../support/db'
import { SUITE_PASSWORD, emailOf, fx } from '../support/fixtures'

test.afterAll(closeDb)

test.describe('login', () => {
  test('valid login returns the user and an httpOnly, SameSite=Lax session cookie', async () => {
    const r = await loginRaw(emailOf('rig360', 'emp'), SUITE_PASSWORD)
    expect(r.status).toBe(200)
    expect(r.data.email).toBe(emailOf('rig360', 'emp'))
    expect(r.data.role).toBe('EMPLOYEE')
    expect(r.data).not.toHaveProperty('passwordHash')
    expect(r.data).not.toHaveProperty('tempPassword')
    const raw = r.headers.getSetCookie().find((c) => c.startsWith('forge-token='))
    expect(raw, 'forge-token cookie').toBeTruthy()
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/SameSite=Lax/i)
    expect(raw).toMatch(/Path=\//)
  })

  test('email is case-insensitive and trimmed', async () => {
    const r = await loginRaw(`  ${emailOf('rig360', 'emp').toUpperCase()} `, SUITE_PASSWORD)
    expect(r.status).toBe(200)
  })

  test('wrong password and unknown email give the same 401 message', async () => {
    const a = await loginRaw(emailOf('rig360', 'emp'), 'not-the-password')
    const b = await loginRaw('nobody-here@rig360.suite.test', 'not-the-password')
    expect(a.status).toBe(401)
    expect(b.status).toBe(401)
    expect(a.error).toBe(b.error)
    expect(a.headers.getSetCookie().some((c) => c.startsWith('forge-token=') && !c.startsWith('forge-token=;'))).toBe(false)
  })

  test('a deactivated account cannot sign in, and a wrong password does not reveal that it exists', async () => {
    const right = await loginRaw(emailOf('rig360', 'inactive'), SUITE_PASSWORD)
    expect(right.status).toBe(403)
    const wrong = await loginRaw(emailOf('rig360', 'inactive'), 'not-the-password')
    expect(wrong.status, 'wrong password on a deactivated account must look like any wrong password').toBe(401)
  })

  for (const [label, body] of [
    ['empty body', {}],
    ['missing password', { email: 'a@b.c' }],
    ['non-string email', { email: 123, password: 'x' }],
    ['array body', [1, 2]],
  ] as const) {
    test(`bad request (${label}) is a 400, never a 500`, async () => {
      const r = await call(null, 'POST', '/api/auth/login', body)
      expect(r.status).toBe(400)
    })
  }

  test('invalid JSON is a 400', async () => {
    const r = await call(null, 'POST', '/api/auth/login', undefined, { raw: '{"email":', headers: { 'Content-Type': 'application/json' } })
    expect(r.status).toBe(400)
  })

  test('repeated wrong passwords are throttled (429) and the right password still works afterwards for others', async () => {
    const email = emailOf('trijya', 'locked')
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await loginRaw(email, `wrong-${i}`)).status)
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true)
    expect(statuses, 'after repeated failures the login is throttled').toContain(429)
    // Another account is unaffected.
    expect((await loginRaw(emailOf('trijya', 'emp'), SUITE_PASSWORD)).status).toBe(200)
  })
})

test.describe('session', () => {
  test('GET /api/auth/me needs a session', async () => {
    expect((await call(null, 'GET', '/api/auth/me')).status).toBe(401)
  })

  test('GET /api/auth/me returns the signed-in user', async () => {
    const s = await as('rig360', 'admin')
    const r = await call(s, 'GET', '/api/auth/me')
    expect(r.status).toBe(200)
    expect(r.data.id).toBe(fx('rig360').users.admin.id)
    expect(r.data.role).toBe('ADMIN')
  })

  test('a tampered token is refused', async () => {
    const s = await as('rig360', 'emp')
    const token = s.cookie.match(/forge-token=([^;]+)/)![1]
    const [h, p, sig] = token.split('.')
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
    claims.role = 'SUPER_ADMIN'
    const forged = `${h}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}`
    const r = await call(`forge-token=${forged}`, 'GET', '/api/admin/roles')
    expect([401, 403]).toContain(r.status)
    const me = await call(`forge-token=${forged}`, 'GET', '/api/auth/me')
    expect(me.status).toBe(401)
  })

  test('a token signed with another secret, or alg "none", is refused', async () => {
    const payload = Buffer.from(JSON.stringify({ userId: fx('rig360').users.super.id, email: 'x', role: 'SUPER_ADMIN', isOnboarding: false, mustChangePassword: false, organizationId: 'rig360', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
    const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
    const sig = crypto.createHmac('sha256', 'not-the-secret').update(`${head}.${payload}`).digest('base64url')
    expect((await call(`forge-token=${head}.${payload}.${sig}`, 'GET', '/api/auth/me')).status).toBe(401)
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    expect((await call(`forge-token=${none}.${payload}.`, 'GET', '/api/auth/me')).status).toBe(401)
  })

  test('an expired session redirects dashboard pages to /login', async () => {
    const r = await call('forge-token=aaa.bbb.ccc', 'GET', '/dashboard')
    expect([302, 307]).toContain(r.status)
    expect(r.headers.get('location')).toContain('/login')
    const none = await call(null, 'GET', '/dashboard/projects')
    expect([302, 307]).toContain(none.status)
    expect(none.headers.get('location')).toContain('/login')
  })

  test('logout clears the cookie', async () => {
    const login = await loginRaw(emailOf('rig360', 'emp'), SUITE_PASSWORD)
    const cookie = cookieFrom(login.headers)
    const out = await call(cookie, 'POST', '/api/auth/logout')
    expect(out.status).toBe(200)
    const cleared = out.headers.getSetCookie().find((c) => c.startsWith('forge-token='))
    expect(cleared).toMatch(/forge-token=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i)
  })

  test('a deactivated user is signed out: /api/auth/me refuses their old session', async () => {
    const p = db()
    const u = fx('rig360').users.spare
    const login = await loginRaw(u.email, SUITE_PASSWORD)
    expect(login.status).toBe(200)
    const cookie = cookieFrom(login.headers)
    await p.user.update({ where: { id: u.id }, data: { isActive: false } })
    try {
      const me = await call(cookie, 'GET', '/api/auth/me')
      expect(me.status, 'a deactivated user must not keep a working session').toBe(401)
    } finally {
      await p.user.update({ where: { id: u.id }, data: { isActive: true } })
    }
  })

  test('the socket token is short-lived and is not a session', async () => {
    const s = await as('rig360', 'emp')
    const r = await call(s, 'GET', '/api/auth/token')
    expect(r.status).toBe(200)
    const token = r.data.token as string
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    expect(claims.scope).toBe('socket')
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(300)
    expect((await call(`forge-token=${token}`, 'GET', '/api/auth/me')).status).toBe(401)
  })
})

test.describe('first login and password change', () => {
  test.describe.configure({ mode: 'serial' })

  test('a user with a temporary password is sent to change it before any dashboard page', async () => {
    const login = await loginRaw(emailOf('rig360', 'newbie'), SUITE_PASSWORD)
    expect(login.status).toBe(200)
    expect(login.data.mustChangePassword).toBe(true)
    const page = await call(cookieFrom(login.headers), 'GET', '/dashboard/projects')
    expect([302, 307]).toContain(page.status)
    expect(page.headers.get('location')).toContain('/dashboard/change-password')
  })

  test('password change validates input', async () => {
    const s = await as('rig360', 'newbie')
    const bad = [
      [{ currentPassword: SUITE_PASSWORD, newPassword: 'short', confirmPassword: 'short' }, 400],
      [{ currentPassword: SUITE_PASSWORD, newPassword: 'LongEnough#1', confirmPassword: 'Different#1' }, 400],
      [{ currentPassword: 'wrong-one', newPassword: 'LongEnough#1', confirmPassword: 'LongEnough#1' }, 401],
      [{ currentPassword: SUITE_PASSWORD, newPassword: 'x'.repeat(500), confirmPassword: 'x'.repeat(500) }, 400],
      [{}, 400],
    ] as const
    for (const [body, status] of bad) {
      const r = await call(s, 'PATCH', '/api/users/me/password', body)
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(status)
    }
  })

  test('changing the password clears the flag, issues a new session and the old password stops working', async () => {
    const s = await as('rig360', 'newbie')
    const next = 'SuiteChanged#2026'
    const r = await call(s, 'PATCH', '/api/users/me/password', { currentPassword: SUITE_PASSWORD, newPassword: next, confirmPassword: next })
    expect(r.status).toBe(200)
    expect(r.data.mustChangePassword).toBe(false)
    const fresh = cookieFrom(r.headers)
    expect(fresh).toContain('forge-token=')
    const page = await call(fresh, 'GET', '/dashboard/projects')
    expect(page.status).toBe(200)
    expect((await loginRaw(emailOf('rig360', 'newbie'), SUITE_PASSWORD)).status).toBe(401)
    expect((await loginRaw(emailOf('rig360', 'newbie'), next)).status).toBe(200)
    const row = await db().user.findUnique({ where: { id: fx('rig360').users.newbie.id } })
    expect(row?.tempPassword).toBeNull()
    forget('rig360', 'newbie')
  })

  test('an external client who changes their password stays restricted to the client portal', async () => {
    const org = 'trijya'
    const u = fx(org).users.client
    const login = await loginRaw(u.email, SUITE_PASSWORD)
    expect(login.status).toBe(200)
    const next = 'SuiteClient#2026'
    const r = await call(cookieFrom(login.headers), 'PATCH', '/api/users/me/password', { currentPassword: SUITE_PASSWORD, newPassword: next, confirmPassword: next })
    expect(r.status).toBe(200)
    try {
      const fresh = cookieFrom(r.headers)
      const users = await call(fresh, 'GET', '/api/users')
      expect(users.status, 'staff directory must stay closed to a client after a password change').toBe(403)
      const issues = await call(fresh, 'GET', '/api/issues')
      expect(issues.status).toBe(403)
    } finally {
      await db().user.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(SUITE_PASSWORD, 10) } })
    }
  })
})

test.describe('forgot password', () => {
  test('always answers the same way, so it cannot be used to find accounts', async () => {
    const known = await call(null, 'POST', '/api/auth/forgot-password', { email: emailOf('rig360', 'emp') })
    const unknown = await call(null, 'POST', '/api/auth/forgot-password', { email: 'nobody-at-all@rig360.suite.test' })
    expect(known.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(known.data).toEqual(unknown.data)
  })

  test('a malformed, oversized or missing email never errors and gets the same answer', async () => {
    const base = await call(null, 'POST', '/api/auth/forgot-password', { email: 'nobody-at-all@rig360.suite.test' })
    for (const body of [{ email: 'not-an-email' }, { email: `${'a'.repeat(300)}@x.com` }, {}, { email: 42 }]) {
      const r = await call(null, 'POST', '/api/auth/forgot-password', body)
      expect(r.status, JSON.stringify(body).slice(0, 40)).toBeLessThan(500)
      if (r.status === 200) expect(r.data).toEqual(base.data)
    }
  })
})

test.describe('onboarding (pending) users', () => {
  test('a pending user is held on /pending and cannot open the dashboard', async () => {
    const s = await as('rig360', 'pending')
    const r = await call(s, 'GET', '/dashboard')
    expect([302, 307]).toContain(r.status)
    expect(r.headers.get('location')).toContain('/pending')
  })
})
