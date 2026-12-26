/** The folders that are shut in the app are shut in the new library: the same rules, sent along with every question. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { decideAccess, isUnder, shutFolders, type FolderPolicy, type Principal } from '@/lib/nas/folder-policy'
import { officeReaders } from '@/lib/rag/forge-door/readers'

const policy = (more: Partial<FolderPolicy>): FolderPolicy => ({ id: 'p', server: null, pathPrefix: '/Office/HR', allowRoles: [], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true, ...more })
const PEOPLE: Principal[] = [{ userId: 'u-1', role: 'EMPLOYEE' }, { userId: 'u-2', role: 'EMPLOYEE', customRoleId: 'c-1' }, { userId: 'u-3', role: 'ADMIN' }]
const POLICIES = [
  policy({ id: 'a', allowRoles: ['ADMIN'] }), policy({ id: 'b', server: 'DRIVE1', pathPrefix: '/Work', denyUserIds: ['u-1'] }),
  policy({ id: 'c', pathPrefix: '\\Tenders\\', allowRoles: ['custom:c-1'], allowUserIds: ['u-3'] }), policy({ id: 'd', pathPrefix: '/Open', denyRoles: ['EMPLOYEE'], isActive: false }),
]
const PLACES: Array<[string, string]> = [['DRIVE1', '/Office/HR/a.pdf'], ['DRIVE1', '/office/hrd/a.pdf'], ['drive1', '/work/x/a.pdf'], ['DRIVE2', '/Work/a.pdf'], ['DRIVE2', '/Tenders/a.pdf'], ['DRIVE1', '/Open/a.pdf'], ['DRIVE1', '/a.pdf']]

test('shut folders say the same as the folder rules of the app, for every person and place', () => {
  for (const who of PEOPLE) {
    const shut = shutFolders(POLICIES, who)
    for (const [server, path] of PLACES) {
      const closed = shut.some((s) => (s.server === null || s.server.toLowerCase() === server.toLowerCase()) && isUnder(path, s.folder))
      assert.equal(!closed, decideAccess(POLICIES, who, server, path).allowed, `${who.userId} ${server}${path}`)
    }
  }
})

test('somebody the app does not know may open nothing', () => {
  assert.deepEqual(shutFolders(POLICIES, null), [{ server: null, folder: '/' }])
})

test('when the folders cannot be checked, the reader goes without them: the engine then opens no office file', async () => {
  const [one, two] = await officeReaders([{ id: 'u-1' }, { id: 'u-2' }], async (id) => { if (id === 'u-2') throw new Error('away'); return [{ server: null, folder: '/Office/HR' }] })
  assert.deepEqual(one, { user: 'u-1', groups: ['staff'], shut: [{ server: null, folder: '/Office/HR' }] })
  assert.ok(!('shut' in two!))
})
