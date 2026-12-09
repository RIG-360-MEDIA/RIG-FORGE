// Gap A4: admin folder access policies (deny wins, default company-wide).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { customRoleKey, decideAccess, isUnder, normalizePath, validatePolicyInput, type FolderPolicy } from '../../lib/nas/folder-policy'
import { accessFrom, isMissingTable, joinNasPath } from '../../lib/nas/folder-access'

const pol = (over: Partial<FolderPolicy>): FolderPolicy => ({
  id: over.id ?? 'p', server: null, pathPrefix: '/HR', allowRoles: [], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true, ...over,
})
const emp = { userId: 'u-emp', role: 'EMPLOYEE' }
const admin = { userId: 'u-admin', role: 'ADMIN' }
const hr = { userId: 'u-hr', role: 'EMPLOYEE', customRoleId: 'role-hr' }

test('paths: case-insensitive, whole folder names, slashes normalised', () => {
  assert.equal(normalizePath('\\HR\\\\Pay//'), '/hr/pay')
  assert.ok(isUnder('/HR/salaries.xlsx', '/hr'))
  assert.ok(isUnder('/hr', '/HR/'))
  assert.ok(!isUnder('/HRMS/x.pdf', '/HR'), 'prefix must end at a folder boundary')
  assert.ok(!isUnder('/Projects/HR/x', '/HR'))
})

test('no policy: company-wide, as today', () => {
  assert.equal(decideAccess([], emp, 'WD', '/HR/x.pdf').allowed, true)
  // An admin with no policies: the open view.
  const open = accessFrom([], { userId: 'a', role: 'ADMIN' })
  assert.equal(open.restricted, false)
  assert.equal(open.canRead('WD', '/anything'), true)
  // An employee with no policies: every folder, but no identity papers (A4).
  const empView = accessFrom([], emp)
  assert.equal(empView.canRead('WD', '/HR/x.pdf'), true)
  assert.equal(empView.canRead('WD', '/HR/aadhaar.pdf'), false)
  // An unknown or deactivated caller: nothing.
  assert.equal(accessFrom([], null).canRead('WD', '/anything'), false)
})

test('allow list restricts the folder and everything under it, only there', () => {
  const ps = [pol({ id: 'hr', allowRoles: ['ADMIN', customRoleKey('role-hr')] })]
  assert.deepEqual(decideAccess(ps, emp, 'WD', '/HR/pay/x.xlsx'), { allowed: false, policyId: 'hr', reason: 'not_in_allow_list' })
  assert.equal(decideAccess(ps, admin, 'WD', '/HR/x').allowed, true)
  assert.equal(decideAccess(ps, hr, 'WD', '/hr/x').allowed, true, 'custom role allowed')
  assert.equal(decideAccess(ps, emp, 'WD', '/Projects/x').allowed, true, 'other folders unaffected')
})

test('deny wins over every allow, including a user allow and an admin role', () => {
  const ps = [
    pol({ id: 'hr', allowRoles: ['ADMIN'], allowUserIds: ['u-admin'] }),
    pol({ id: 'deny', pathPrefix: '/HR/Board', denyUserIds: ['u-admin'] }),
  ]
  assert.deepEqual(decideAccess(ps, admin, 'WD', '/HR/Board/minutes.pdf'), { allowed: false, policyId: 'deny', reason: 'denied' })
  assert.equal(decideAccess(ps, admin, 'WD', '/HR/other.pdf').allowed, true)
  const roleDeny = [pol({ id: 'd', denyRoles: ['EMPLOYEE'] })]
  assert.equal(decideAccess(roleDeny, emp, 'WD', '/HR/x').allowed, false)
  assert.equal(decideAccess(roleDeny, admin, 'WD', '/HR/x').allowed, true, 'deny-only policy does not restrict others')
})

test('nested restrictions intersect', () => {
  const ps = [
    pol({ id: 'outer', pathPrefix: '/Accounts', allowRoles: ['ADMIN', customRoleKey('role-hr')] }),
    pol({ id: 'inner', pathPrefix: '/Accounts/Salaries', allowRoles: ['ADMIN'] }),
  ]
  assert.equal(decideAccess(ps, hr, 'WD', '/Accounts/invoices.pdf').allowed, true)
  assert.equal(decideAccess(ps, hr, 'WD', '/Accounts/Salaries/2026.xlsx').allowed, false)
  assert.equal(decideAccess(ps, admin, 'WD', '/Accounts/Salaries/2026.xlsx').allowed, true)
})

test('server scoping and inactive policies', () => {
  const ps = [pol({ id: 's', server: 'WD', allowRoles: ['ADMIN'] }), pol({ id: 'off', pathPrefix: '/Projects', allowRoles: ['ADMIN'], isActive: false })]
  assert.equal(decideAccess(ps, emp, 'wd', '/HR/x').allowed, false, 'server name case-insensitive')
  assert.equal(decideAccess(ps, emp, 'Seagate', '/HR/x').allowed, true)
  assert.equal(decideAccess(ps, emp, 'WD', '/Projects/x').allowed, true, 'inactive policy ignored')
})

test('unknown caller (deactivated or missing user) is refused when any policy exists', () => {
  const a = accessFrom([pol({ allowRoles: ['ADMIN'] })], null)
  assert.equal(a.canRead('WD', '/Projects/x'), false)
})

test('filter keeps only what the caller may open; list entries joined to their folder', () => {
  const a = accessFrom([pol({ id: 'hr', allowRoles: ['ADMIN'] })], emp)
  const items = [{ name: 'HR', path: '/HR' }, { name: 'Projects', path: '/Projects' }, { name: 'x', path: '/HR/x' }]
  assert.deepEqual(a.filter(items, () => 'WD', (i) => i.path).map((i) => i.name), ['Projects'])
  assert.equal(joinNasPath('/', 'HR'), '/HR')
  assert.equal(joinNasPath('/a/', 'b'), '/a/b')
})

test('missing table detection (the SQL not applied = current behaviour)', () => {
  assert.equal(isMissingTable({ code: 'P2021' }), true)
  assert.equal(isMissingTable({ code: 'P2010', meta: { code: '42P01' } }), true)
  assert.equal(isMissingTable({ code: 'P1001' }), false)
})

test('admin input validation', () => {
  const roles = ['SUPER_ADMIN', 'ADMIN', 'EMPLOYEE', customRoleKey('role-hr')]
  const ok = validatePolicyInput({ pathPrefix: '\\HR\\Pay\\', allowRoles: ['ADMIN', 'ADMIN'], server: ' WD ' }, roles)
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.value.pathPrefix, '/HR/Pay')
    assert.deepEqual(ok.value.allowRoles, ['ADMIN'])
    assert.equal(ok.value.server, 'WD')
  }
  assert.equal(validatePolicyInput({ pathPrefix: 'HR', allowRoles: ['ADMIN'] }, roles).ok, false)
  assert.equal(validatePolicyInput({ pathPrefix: '/HR/../x', allowRoles: ['ADMIN'] }, roles).ok, false)
  assert.equal(validatePolicyInput({ pathPrefix: '/', allowRoles: ['ADMIN'] }, roles).ok, false)
  assert.equal(validatePolicyInput({ pathPrefix: '/HR', allowRoles: ['OWNER'] }, roles).ok, false)
  assert.equal(validatePolicyInput({ pathPrefix: '/HR' }, roles).ok, false, 'a policy must say something')
  assert.equal(validatePolicyInput({ pathPrefix: '/HR', allowUserIds: [1] }, roles).ok, false)
})
