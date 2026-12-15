// Plan P6 ST6.06.03: the NAS access filter inside the search equals
// decideAccess folder by folder, and fails closed.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { deniedFolderKeys, filterAllows, folderKeys, nasAclFilter, policyKey } from '../../lib/nas/acl-filter'
import { trijyaDefaultPolicies } from '../../lib/nas/default-folder-policies'
import { decideAccess, type FolderPolicy, type Principal } from '../../lib/nas/folder-policy'

// Shared with scripts/nas-connector/test_acl_projection.py (keep identical).
const FOLDER_KEY_CASES: [string, string, string[]][] = [
  ['WD-Projects', '\\\\HR\\\\Salaries\\\\2024.xlsx',
    ['*|/', '*|/hr', '*|/hr/salaries', '*|/hr/salaries/2024.xlsx',
      'wd-projects|/', 'wd-projects|/hr', 'wd-projects|/hr/salaries', 'wd-projects|/hr/salaries/2024.xlsx']],
  ['nas1', '/A//b/./c.pdf', ['*|/', '*|/a', '*|/a/b', '*|/a/b/c.pdf', 'nas1|/', 'nas1|/a', 'nas1|/a/b', 'nas1|/a/b/c.pdf']],
]

/** A point payload as the projection writes it (organizationId + acl_folders). */
const pt = (server: string, path: string, organizationId = 'trijya') => ({ organizationId, acl_folders: folderKeys(server, path) })

const P = (id: string, server: string | null, pathPrefix: string, o: Partial<FolderPolicy> = {}): FolderPolicy => ({
  id, server, pathPrefix, allowRoles: [], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true, ...o,
})
const POLICIES: FolderPolicy[] = [
  P('hr', null, '/HR', { allowRoles: ['ADMIN', 'SUPER_ADMIN'] }),
  P('acc', 'nas1', '/Accounts', { allowUserIds: ['u-acc'], allowRoles: ['custom:finance'] }),
  P('acc-2024', 'nas1', '/Accounts/2024', { allowUserIds: ['u-acc'] }), // nested: both must allow
  P('noisy', null, '/Projects/Site', { denyUserIds: ['u-bad'] }),
  P('old', null, '/Projects', { allowRoles: ['ADMIN'], isActive: false }),
]
const PEOPLE: Principal[] = [
  { userId: 'u-emp', role: 'EMPLOYEE' },
  { userId: 'u-acc', role: 'EMPLOYEE' },
  { userId: 'u-fin', role: 'EMPLOYEE', customRoleId: 'finance' },
  { userId: 'u-bad', role: 'EMPLOYEE' },
  { userId: 'u-admin', role: 'ADMIN' },
]
const FILES: [string, string][] = [
  ['nas1', '/HR/pay.pdf'], ['nas2', '/hr/x/pay.pdf'], ['nas1', '/Accounts/a.pdf'], ['nas2', '/Accounts/a.pdf'],
  ['nas1', '/Accounts/2024/b.pdf'], ['nas1', '/Projects/Site/c.pdf'], ['nas1', '/Projects/d.pdf'], ['nas1', '/Library/e.pdf'],
  ['NAS1', '/accounts/2024/F.PDF'], ['nas1', '/HRM/notes.pdf'],
]

test('folder keys equal the Python projection', () => {
  for (const [server, path, want] of FOLDER_KEY_CASES) assert.deepEqual(folderKeys(server, path).sort(), [...want].sort())
})

test('denied keys: deny entries, allow lists, custom roles, server-specific and inactive policies', () => {
  assert.deepEqual(deniedFolderKeys(POLICIES, PEOPLE[0]!), ['*|/hr', 'nas1|/accounts', 'nas1|/accounts/2024'])
  assert.deepEqual(deniedFolderKeys(POLICIES, PEOPLE[2]!), ['*|/hr', 'nas1|/accounts/2024'])
  assert.deepEqual(deniedFolderKeys(POLICIES, PEOPLE[3]!), ['*|/hr', '*|/projects/site', 'nas1|/accounts', 'nas1|/accounts/2024'])
  assert.equal(policyKey(POLICIES[1]!), 'nas1|/accounts')
})

test('the in-search filter decides exactly as decideAccess for every person and file', () => {
  for (const who of PEOPLE) {
    const filter = nasAclFilter('trijya', POLICIES, who)
    for (const [server, path] of FILES) {
      assert.equal(filterAllows(filter, pt(server, path)), decideAccess(POLICIES, who, server, path).allowed,
        `${who.userId} ${server}:${path}`)
    }
  }
})

test('same on the seeded Trijya default policies', () => {
  const policies = trijyaDefaultPolicies().map((p, i) => ({ ...p, id: `p${i}`, isActive: true }))
  const people: Principal[] = [{ userId: 'someone-new', role: 'EMPLOYEE' }, { userId: 'a1', role: 'ADMIN' }]
  const paths = policies.map((p) => [p.server ?? 'WD', `${p.pathPrefix}/sub/file.pdf`] as [string, string])
    .concat([['WD', '/Projects/open.pdf'], ['Seagate', '/Library/nbc.pdf']])
  for (const who of people) {
    const filter = nasAclFilter('trijya', policies, who)
    for (const [server, path] of paths) {
      assert.equal(filterAllows(filter, pt(server, path)), decideAccess(policies, who, server, path).allowed, `${who.userId} ${path}`)
    }
  }
})

test('fails closed: no principal, no org, or a point without keys', () => {
  assert.equal(nasAclFilter('trijya', POLICIES, null), null)
  assert.equal(nasAclFilter('', POLICIES, PEOPLE[0]!), null)
  const f = nasAclFilter('trijya', [], PEOPLE[0]!)!
  assert.deepEqual(f.must_not[0], { is_empty: { key: 'acl_folders' } })
  assert.equal(filterAllows(f, { organizationId: 'trijya', acl_folders: [] }), false)
  assert.equal(filterAllows(f, { organizationId: 'trijya' }), false)
  assert.equal(filterAllows(null, pt('nas1', '/a.pdf')), false)
})

test('filter shape: org scope plus one deny clause', () => {
  const f = nasAclFilter('trijya', POLICIES, PEOPLE[0]!)!
  assert.deepEqual(f.must, [{ key: 'organizationId', match: { value: 'trijya' } }])
  assert.deepEqual(f.must_not[1], { key: 'acl_folders', match: { any: ['*|/hr', 'nas1|/accounts', 'nas1|/accounts/2024'] } })
})

// RT-B-05: the JS stand-in for the Qdrant filter must evaluate `must` (company
// scope), not only `must_not`, so the post-check catches another company's point.
test('RT-B-05: filterAllows evaluates the company clause (must), and fails closed without one', () => {
  const f = nasAclFilter('trijya', POLICIES, PEOPLE[4]!)!
  assert.equal(filterAllows(f, pt('nas1', '/Library/e.pdf')), true, 'own company, open folder')
  assert.equal(filterAllows(f, pt('nas1', '/Library/e.pdf', 'other-co')), false, 'another company')
  assert.equal(filterAllows(f, { acl_folders: folderKeys('nas1', '/Library/e.pdf') }), false, 'point without organizationId')
  assert.equal(filterAllows({ must: [], must_not: f.must_not }, pt('nas1', '/Library/e.pdf')), false, 'a filter with no company clause allows nothing')
})
