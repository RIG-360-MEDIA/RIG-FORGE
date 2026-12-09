// Gap A4 / decision D-8: the default folder policies seeded for Trijya.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  ADMIN_ROLES,
  TRIJYA_PERSONAL_FOLDERS,
  missingDefaults,
  policyKey,
  trijyaDefaultPolicies,
} from '../../lib/nas/default-folder-policies'
import { decideAccess, validatePolicyInput, type FolderPolicy, type Principal } from '../../lib/nas/folder-policy'

const policies: FolderPolicy[] = trijyaDefaultPolicies().map((p, i) => ({ ...p, id: `p${i}`, isActive: true }))
const harsh: Principal = { userId: TRIJYA_PERSONAL_FOLDERS.HARSH!, role: 'EMPLOYEE' }
const lalit: Principal = { userId: TRIJYA_PERSONAL_FOLDERS.LALIT!, role: 'EMPLOYEE' }
const newcomer: Principal = { userId: 'someone-new', role: 'EMPLOYEE' }
const admin: Principal = { userId: 'admin-1', role: 'ADMIN' }
const superAdmin: Principal = { userId: 'sa-1', role: 'SUPER_ADMIN' }
const can = (who: Principal, server: string, path: string) => decideAccess(policies, who, server, path).allowed

test('D-8: every default policy is valid input for the admin API', () => {
  for (const p of trijyaDefaultPolicies()) {
    const v = validatePolicyInput({ ...p }, [...ADMIN_ROLES, 'EMPLOYEE'])
    assert.ok(v.ok, `${p.server} ${p.pathPrefix}: ${v.ok ? '' : v.error}`)
  }
})

test('D-8: no two defaults name the same folder', () => {
  const keys = trijyaDefaultPolicies().map(policyKey)
  assert.equal(new Set(keys).size, keys.length)
})

test('D-8: an employee cannot open private folders', () => {
  const restricted: Array<[string, string]> = [
    ['WD', '/Users/LALIT/drawings/a.dwg'],
    ['WD', '/users/lalit'], // case does not help
    ['WD', '/Users/ADITYA/x.pdf'],
    ['WD', '/Anjana/PERSONAL/x.pdf'],
    ['WD', '/Miscellaneous/Resumes/cv.pdf'],
    ['WD', '/TRIJYA 3 BACKUP/D DRIVE/x'],
    ['WD', '/01 ARCHITECTURE/Form 16A/a.pdf'],
    ['Seagate Download', '/A/advance tax/x.xlsx'],
    ['Seagate Download', '/DBAA/ADHAAR/x.jpg'],
    ['Seagate Download', '/Trijya Realty NEW REVISED MAP/Sale Deed 2 AMAN VIHAR/x.pdf'],
    ['Seagate Download', '/utility data/Architect sign/sign.png'],
    ['Seagate Scan', '/gulshan ji/scan.pdf'],
    ['WD Scans', '/REGISTRIES/deed.pdf'],
  ]
  for (const [server, path] of restricted) {
    assert.equal(can(harsh, server, path), false, `${server} ${path}`)
    assert.equal(can(newcomer, server, path), false, `${server} ${path} (newcomer)`)
  }
})

test('D-8: each person opens their own folder, not a colleague\'s', () => {
  assert.equal(can(harsh, 'WD', '/Users/HARSH/site/a.pdf'), true)
  assert.equal(can(harsh, 'WD', '/Users'), true) // listing /Users: entries are filtered
  assert.equal(can(lalit, 'WD', '/Users/LALIT'), true)
  assert.equal(can(lalit, 'WD', '/Users/HARSH'), false)
  assert.equal(can(newcomer, 'WD', '/Users'), false)
})

test('D-8: a /Users listing shows an employee only their own folder', () => {
  const entries = ['ADITYA', 'Admin', 'archana', 'GANA', 'HARSH', 'LALIT', 'SAHIL', 'SURAJ']
  assert.deepEqual(entries.filter((e) => can(harsh, 'WD', `/Users/${e}`)), ['HARSH'])
  assert.deepEqual(entries.filter((e) => can(admin, 'WD', `/Users/${e}`)), entries)
})

test('D-8: work folders stay open to everyone', () => {
  for (const [server, path] of [
    ['WD', '/01 ARCHITECTURE/03 COMMERCIAL/a.dwg'],
    ['WD', '/Standards/TOILET STANDARDS/x.pdf'],
    ['WD', '/utility data/By_Laws/x.pdf'],
    ['Seagate Download', '/Architecture/ASHOK PARMAR/x.dwg'],
    ['Seagate Download', '/Building bye laws/Maharashtra/x.pdf'],
    ['Seagate Download', '/AUTOPLAN/mdda/x'],
    ['Seagate Download', '/Archive/x'], // '/A' covers '/A/..', never '/Archive'
    ['WD Public', '/Lalit/Rishikesh/x.dwg'],
  ] as const) {
    assert.equal(can(harsh, server, path), true, `${server} ${path}`)
  }
})

test('D-8: admins and super admins open everything', () => {
  for (const p of policies) {
    assert.equal(can(admin, p.server!, `${p.pathPrefix}/x`), true, p.pathPrefix)
    assert.equal(can(superAdmin, p.server!, `${p.pathPrefix}/x`), true, p.pathPrefix)
  }
})

test('D-8: the seed adds only missing folders and keeps admin edits', () => {
  const defaults = trijyaDefaultPolicies()
  assert.equal(missingDefaults([], defaults).length, defaults.length)
  const existing = [{ server: 'wd', pathPrefix: '/users' }, { server: 'Seagate Download', pathPrefix: '/A' }]
  const missing = missingDefaults(existing, defaults)
  assert.equal(missing.length, defaults.length - 2)
  assert.ok(!missing.some((m) => m.pathPrefix === '/Users' || (m.server === 'Seagate Download' && m.pathPrefix === '/A')))
  assert.equal(missingDefaults(defaults, defaults).length, 0)
})

test('A4: identity papers anywhere are refused to employees, kept for admins and the folder owner', () => {
  const idFiles: Array<[string, string]> = [
    ['Seagate Download', '/Architecture/ASHOK PARMAR/aadhar card.pdf'],
    ['WD', '/01 submission/documents/PAN card scan.jpg'],
    ['WD', '/01 ARCHITECTURE/04 RESIDENTIAL/client/Form16 2024.pdf'],
    ['WD', '/01 submission/Aadhaar/scan001.pdf'], // by folder name
  ]
  for (const [server, path] of idFiles) {
    assert.equal(can(harsh, server, path), false, path)
    assert.equal(decideAccess(policies, harsh, server, path).allowed ? '' : (decideAccess(policies, harsh, server, path) as { reason: string }).reason, 'identity_document')
    assert.equal(can(admin, server, path), true, path)
  }
  // In one's own personal folder: allowed to the owner, not to colleagues.
  assert.equal(can(harsh, 'WD', '/Users/HARSH/my aadhar.pdf'), true)
  assert.equal(can(lalit, 'WD', '/Users/HARSH/my aadhar.pdf'), false)
  // Locality names that contain the letters are not ID papers.
  assert.equal(can(harsh, 'WD', '/01 submission/SAHASRDHARA RESIDECY/plan.pdf'), true)
  // Also with no folder policies at all.
  assert.equal(decideAccess([], harsh, 'WD', '/x/passport.pdf').allowed, false)
  assert.equal(decideAccess([], admin, 'WD', '/x/passport.pdf').allowed, true)
  assert.equal(decideAccess([], harsh, 'WD', '/x/plan.pdf').allowed, true)
})
