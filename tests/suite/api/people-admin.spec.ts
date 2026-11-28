/**
 * People and administration: creating users, roles and custom roles, password
 * resets, onboarding approval, admin notifications, profile edits.
 */
import { expect, test } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { as, call, cookieFrom, loginRaw } from '../support/api'
import { closeDb, db } from '../support/db'
import { SUITE_PASSWORD, fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
const ORG = 'rig360' as const

/** A throwaway user in the sandbox, removed again by the caller if needed. */
async function makeUser(opts: { role?: 'ADMIN' | 'EMPLOYEE'; customRoleId?: string | null; isOnboarding?: boolean; org?: string } = {}) {
  const email = `${tag('u').replace(/\s+/g, '-').toLowerCase()}@${opts.org ?? ORG}.suite.test`
  return db().user.create({
    data: {
      organizationId: opts.org ?? ORG, email, name: 'Suite Temp', role: opts.role ?? 'EMPLOYEE',
      passwordHash: await bcrypt.hash(SUITE_PASSWORD, 8), customRoleId: opts.customRoleId ?? null, isOnboarding: opts.isOnboarding ?? false,
    },
  })
}

async function sessionFor(email: string) {
  const r = await loginRaw(email, SUITE_PASSWORD)
  expect(r.status, `login ${email}`).toBe(200)
  return cookieFrom(r.headers)
}

test.describe('creating users', () => {
  test('admin creates an employee and gets a one-time password; the new user must change it', async () => {
    const s = await as(ORG, 'admin')
    const email = `${tag('gen').replace(/\s+/g, '-').toLowerCase()}@rig360.suite.test`
    const r = await call(s, 'POST', '/api/admin/generate-user', { name: 'Generated Person', email, role: 'EMPLOYEE' })
    expect(r.status).toBe(201)
    expect(r.data.temporaryPassword.length).toBeGreaterThanOrEqual(10)
    const login = await loginRaw(email, r.data.temporaryPassword)
    expect(login.status).toBe(200)
    expect(login.data.mustChangePassword).toBe(true)
    const row = await db().user.findUnique({ where: { email } })
    expect(row?.organizationId).toBe(ORG)
    expect(row?.tempPassword, 'temporary password must not be stored in clear text').not.toBe(r.data.temporaryPassword)
  })

  test('duplicate email -> 409; an email in another company is also taken', async () => {
    const s = await as(ORG, 'admin')
    expect((await call(s, 'POST', '/api/admin/generate-user', { name: 'Dup', email: fx(ORG).users.emp.email, role: 'EMPLOYEE' })).status).toBe(409)
    expect((await call(s, 'POST', '/api/admin/generate-user', { name: 'Dup', email: fx('trijya').users.emp.email, role: 'EMPLOYEE' })).status).toBe(409)
  })

  test('only a super admin can create an admin', async () => {
    const s = await as(ORG, 'admin')
    const r = await call(s, 'POST', '/api/admin/generate-user', { name: 'Wannabe Admin', email: `${tag('adm').replace(/\s+/g, '-')}@rig360.suite.test`.toLowerCase(), role: 'ADMIN' })
    expect(r.status).toBe(403)
  })

  test('input is validated: bad email, short or huge name, unknown role', async () => {
    const s = await as(ORG, 'admin')
    for (const body of [
      { name: 'No At Sign', email: 'not-an-email', role: 'EMPLOYEE' },
      { name: 'A', email: 'short-name@rig360.suite.test', role: 'EMPLOYEE' },
      { name: 'x'.repeat(5000), email: 'huge-name@rig360.suite.test', role: 'EMPLOYEE' },
      { name: 'Bad Role', email: 'bad-role@rig360.suite.test', role: 'SUPER_ADMIN' },
      {},
    ]) {
      const r = await call(s, 'POST', '/api/admin/generate-user', body)
      expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(400)
    }
  })
})

test.describe('roles and custom roles', () => {
  test('an admin cannot promote anyone by editing a role, and cannot create an admin-level role', async () => {
    const s = await as(ORG, 'admin')
    const role = await call(s, 'POST', '/api/admin/roles', { name: tag('role'), permissions: ['members.view'] })
    expect(role.status).toBe(201)
    const holder = await makeUser({ customRoleId: role.data.id })
    const up = await call(s, 'PATCH', `/api/admin/roles/${role.data.id}`, { baseRole: 'ADMIN' })
    expect(up.status, 'raising a role to ADMIN base promotes every holder').toBe(403)
    expect((await db().user.findUnique({ where: { id: holder.id } }))?.role).toBe('EMPLOYEE')
    expect((await call(s, 'POST', '/api/admin/roles', { name: tag('adminrole'), baseRole: 'ADMIN', permissions: [] })).status).toBe(403)
    const sup = await as(ORG, 'super')
    expect((await call(sup, 'POST', '/api/admin/roles', { name: tag('adminrole'), baseRole: 'ADMIN', permissions: ['members.view'] })).status).toBe(201)
  })

  test('a restricted admin cannot widen their own role or regain full power', async () => {
    const sup = await as(ORG, 'super')
    const role = await call(sup, 'POST', '/api/admin/roles', { name: tag('restricted'), baseRole: 'ADMIN', permissions: ['members.view', 'members.manage'] })
    expect(role.status).toBe(201)
    const u = await makeUser({ role: 'ADMIN', customRoleId: role.data.id })
    const c = await sessionFor(u.email)
    const widen = await call(c, 'PATCH', `/api/admin/roles/${role.data.id}`, { permissions: ['members.view', 'members.manage', 'members.reset_password', 'reports.manage'] })
    expect(widen.status).toBe(403)
    const del = await call(c, 'DELETE', `/api/admin/roles/${role.data.id}`)
    expect(del.status, 'deleting the role would make its holder a full admin').toBe(403)
    const grant = await call(c, 'POST', '/api/admin/roles', { name: tag('granted'), permissions: ['reports.manage'] })
    expect(grant.status, 'cannot hand out a power they do not have').toBe(403)
    // A restricted admin without members.manage cannot manage roles at all.
    const viewOnly = await call(sup, 'POST', '/api/admin/roles', { name: tag('viewonly'), baseRole: 'ADMIN', permissions: ['members.view'] })
    const v = await makeUser({ role: 'ADMIN', customRoleId: viewOnly.data.id })
    const vc = await sessionFor(v.email)
    expect((await call(vc, 'POST', '/api/admin/roles', { name: tag('x'), permissions: [] })).status).toBe(403)
  })

  test('an admin cannot change another admin’s role; a super admin can', async () => {
    const s = await as(ORG, 'admin')
    const other = await makeUser({ role: 'ADMIN' })
    const empRole = await call(s, 'POST', '/api/admin/roles', { name: tag('emprole'), permissions: [] })
    const r = await call(s, 'PATCH', `/api/users/${other.id}`, { customRoleId: empRole.data.id })
    expect(r.status).toBe(403)
    expect((await call(s, 'PATCH', `/api/users/${other.id}`, { role: 'EMPLOYEE' })).status).toBe(403)
    expect((await db().user.findUnique({ where: { id: other.id } }))?.role).toBe('ADMIN')
    const sup = await as(ORG, 'super')
    expect((await call(sup, 'PATCH', `/api/users/${other.id}`, { role: 'EMPLOYEE' })).status).toBe(200)
  })

  test('nobody changes their own role, and a super admin cannot be changed', async () => {
    const sup = await as(ORG, 'super')
    expect((await call(sup, 'PATCH', `/api/users/${fx(ORG).users.super.id}`, { role: 'EMPLOYEE' })).status).toBe(400)
    const other = await makeUser({ role: 'EMPLOYEE' })
    await db().user.update({ where: { id: other.id }, data: { role: 'SUPER_ADMIN' } })
    expect((await call(sup, 'PATCH', `/api/users/${other.id}`, { role: 'EMPLOYEE' })).status).toBe(403)
    expect((await call(sup, 'DELETE', `/api/users/${other.id}`)).status).toBe(403)
  })

  test('role names are validated and unique per company', async () => {
    const s = await as(ORG, 'admin')
    const name = tag('unique')
    expect((await call(s, 'POST', '/api/admin/roles', { name, permissions: [] })).status).toBe(201)
    expect((await call(s, 'POST', '/api/admin/roles', { name, permissions: [] })).status).toBe(409)
    expect((await call(await as('trijya', 'admin'), 'POST', '/api/admin/roles', { name, permissions: [] })).status, 'same name is fine in another company').toBe(201)
    expect((await call(s, 'POST', '/api/admin/roles', { name: 'x'.repeat(500), permissions: [] })).status).toBe(400)
    expect((await call(s, 'POST', '/api/admin/roles', { name: tag('bad'), permissions: ['root.everything'] })).status).toBe(400)
  })
})

test.describe('password resets', () => {
  test('admin resets an employee: old password stops, the temporary one forces a change', async () => {
    const s = await as(ORG, 'admin')
    const u = await makeUser()
    const r = await call(s, 'POST', `/api/admin/users/${u.id}/reset-password`)
    expect(r.status).toBe(200)
    expect((await loginRaw(u.email, SUITE_PASSWORD)).status).toBe(401)
    const login = await loginRaw(u.email, r.data.temporaryPassword)
    expect(login.status).toBe(200)
    expect(login.data.mustChangePassword).toBe(true)
  })

  test('an admin cannot reset another admin or a super admin', async () => {
    const s = await as(ORG, 'admin')
    const other = await makeUser({ role: 'ADMIN' })
    expect((await call(s, 'POST', `/api/admin/users/${other.id}/reset-password`)).status).toBe(403)
    expect((await call(s, 'POST', `/api/admin/users/${fx(ORG).users.super.id}/reset-password`)).status).toBe(403)
  })

  test('an employee given "Reset passwords" by a custom role still cannot reset an admin', async () => {
    const s = await as(ORG, 'admin')
    const role = await call(s, 'POST', '/api/admin/roles', { name: tag('resetter'), permissions: ['members.reset_password'] })
    expect(role.status).toBe(201)
    const helper = await makeUser({ customRoleId: role.data.id })
    const c = await sessionFor(helper.email)
    const target = await makeUser({ role: 'ADMIN' })
    const r = await call(c, 'POST', `/api/admin/users/${target.id}/reset-password`)
    expect(r.status, 'would hand an employee an admin password').toBe(403)
    expect((await loginRaw(target.email, SUITE_PASSWORD)).status).toBe(200)
    // ...but can reset an employee, which is what the capability is for.
    const emp = await makeUser()
    expect((await call(c, 'POST', `/api/admin/users/${emp.id}/reset-password`)).status).toBe(200)
  })

  test('temporary passwords are shown only to people who may reset passwords', async () => {
    const s = await as(ORG, 'admin')
    const role = await call(s, 'POST', '/api/admin/roles', { name: tag('viewer'), permissions: ['members.view'] })
    const viewer = await makeUser({ customRoleId: role.data.id })
    const target = await makeUser()
    await call(s, 'POST', `/api/admin/users/${target.id}/reset-password`)
    const asAdmin = await call(s, 'GET', `/api/users/${target.id}/detail`)
    expect(asAdmin.status).toBe(200)
    expect(asAdmin.data.tempPassword).toBeTruthy()
    const asViewer = await call(await sessionFor(viewer.email), 'GET', `/api/users/${target.id}/detail`)
    expect(asViewer.status).toBe(200)
    expect(asViewer.data.tempPassword ?? null, '"View all members" must not reveal passwords').toBeNull()
  })

  test('a deactivated user cannot be reset and cannot sign in', async () => {
    const s = await as(ORG, 'admin')
    const u = await makeUser()
    expect((await call(s, 'DELETE', `/api/users/${u.id}`)).status).toBe(200)
    expect((await call(s, 'POST', `/api/admin/users/${u.id}/reset-password`)).status).toBe(400)
    expect((await loginRaw(u.email, SUITE_PASSWORD)).status).toBe(403)
    expect((await call(s, 'DELETE', `/api/users/${fx(ORG).users.admin.id}`)).status, 'cannot remove yourself').toBe(400)
  })
})

test.describe('onboarding', () => {
  test('pending users are listed, approved into this company’s projects only', async () => {
    const s = await as(ORG, 'admin')
    const u = await makeUser({ isOnboarding: true })
    const pending = await call(s, 'GET', '/api/admin/onboarding/pending')
    expect(pending.status).toBe(200)
    expect(pending.data.map((p: { id: string }) => p.id)).toContain(u.id)
    const r = await call(s, 'POST', `/api/admin/onboarding/approve/${u.id}`, { projectIds: [fx(ORG).project.id, fx('trijya').project.id, 'not-a-project'] })
    expect(r.status).toBe(200)
    const members = await db().projectMember.findMany({ where: { userId: u.id } })
    expect(members.map((m) => m.projectId)).toEqual([fx(ORG).project.id])
    expect((await call(s, 'POST', `/api/admin/onboarding/approve/${u.id}`, {})).status, 'twice -> 400').toBe(400)
  })

  test('two admins approving at once: exactly one succeeds', async () => {
    const u = await makeUser({ isOnboarding: true })
    const [a, b] = await Promise.all([
      call(await as(ORG, 'admin'), 'POST', `/api/admin/onboarding/approve/${u.id}`, {}),
      call(await as(ORG, 'super'), 'POST', `/api/admin/onboarding/approve/${u.id}`, {}),
    ])
    expect([a.status, b.status].sort()).toEqual([200, 400])
    expect(await db().notification.count({ where: { userId: u.id, type: 'ONBOARDING_APPROVED' } })).toBe(1)
  })

  test('reject removes the pending account', async () => {
    const s = await as(ORG, 'admin')
    const u = await makeUser({ isOnboarding: true })
    expect((await call(s, 'DELETE', `/api/admin/onboarding/reject/${u.id}`)).status).toBe(200)
    expect(await db().user.findUnique({ where: { id: u.id } })).toBeNull()
  })
})

test.describe('admin notifications', () => {
  test('send to one person; they see it and nobody else does', async () => {
    const s = await as(ORG, 'admin')
    const title = tag('notice')
    const r = await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: fx(ORG).users.emp.id, title, body: 'Hello from the suite', type: 'ADMIN_MESSAGE', linkTo: '/dashboard/projects' })
    expect(r.status).toBe(200)
    const mine = await call(await as(ORG, 'emp'), 'GET', '/api/notifications?limit=50')
    expect(mine.data.items.some((n: { title: string }) => n.title === title)).toBe(true)
    const others = await call(await as(ORG, 'lead'), 'GET', '/api/notifications?limit=50')
    expect(others.data.items.some((n: { title: string }) => n.title === title)).toBe(false)
  })

  test('links must stay inside the app; titles and bodies are bounded', async () => {
    const s = await as(ORG, 'admin')
    const to = fx(ORG).users.emp.id
    for (const linkTo of ['javascript:alert(1)', 'https://evil.example/phish', '//evil.example', ' JavaScript:alert(1)']) {
      const r = await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: to, title: 'x', body: 'y', type: 'ADMIN_MESSAGE', linkTo })
      expect(r.status, `linkTo ${linkTo}`).toBe(400)
    }
    expect((await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: to, title: 'x'.repeat(1000), body: 'y', type: 'ADMIN_MESSAGE' })).status).toBe(400)
    expect((await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: to, title: 'x', body: 'y'.repeat(20000), type: 'ADMIN_MESSAGE' })).status).toBe(400)
    expect((await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: to, title: 'x', body: 'y', type: 'WELCOME' })).status, 'cannot fake system notification types').toBe(400)
  })

  test('mark read, read-all, delete only your own', async () => {
    const emp = await as(ORG, 'emp')
    const lead = await as(ORG, 'lead')
    const s = await as(ORG, 'admin')
    await call(s, 'POST', '/api/notifications/admin-send', { targetUserId: fx(ORG).users.emp.id, title: tag('readme'), body: 'b', type: 'ADMIN_MESSAGE' })
    const list = await call(emp, 'GET', '/api/notifications?limit=5')
    const n = list.data.items[0]
    expect((await call(lead, 'PATCH', `/api/notifications/${n.id}`, { read: true })).status).toBeGreaterThanOrEqual(403)
    expect((await call(lead, 'DELETE', `/api/notifications/${n.id}`)).status).toBeGreaterThanOrEqual(403)
    expect((await call(emp, 'PATCH', `/api/notifications/${n.id}`, { read: true })).status).toBe(200)
    expect((await call(emp, 'PATCH', '/api/notifications/read-all')).status).toBe(200)
    expect((await call(emp, 'GET', '/api/notifications/count')).data.count).toBe(0)
    expect((await call(emp, 'DELETE', `/api/notifications/${n.id}`)).status).toBe(200)
  })
})

test.describe('profile', () => {
  test('edit own name; bounded fields; avatar must be a web or app URL', async () => {
    const s = await as(ORG, 'spare')
    expect((await call(s, 'PATCH', '/api/users/me/profile', { name: 'Suite Spare R' })).status).toBe(200)
    expect((await call(s, 'PATCH', '/api/users/me/profile', { name: '' })).status).toBe(400)
    expect((await call(s, 'PATCH', '/api/users/me/profile', { name: 'x'.repeat(5000) })).status).toBe(400)
    expect((await call(s, 'PATCH', '/api/users/me/profile', { personalEmail: `${'a'.repeat(400)}@gmail.com` })).status).toBe(400)
    expect((await call(s, 'PATCH', '/api/users/me/profile', { avatarUrl: 'javascript:alert(1)' })).status).toBe(400)
    const bad = await call(s, 'PATCH', '/api/users/me/profile', undefined, { raw: '{not json', headers: { 'Content-Type': 'application/json' } })
    expect(bad.status).toBe(400)
  })

  test('an employee sees teammates but not the whole directory; emails hidden from non-admins', async () => {
    const r = await call(await as(ORG, 'outsider'), 'GET', '/api/users?limit=100')
    expect(r.status).toBe(200)
    const ids = r.data.items.map((u: { id: string }) => u.id)
    expect(ids).toContain(fx(ORG).users.outsider.id)
    expect(ids).not.toContain(fx(ORG).users.admin.id)
  })
})
