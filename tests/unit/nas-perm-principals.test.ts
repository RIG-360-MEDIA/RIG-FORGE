// Plan P6 ST6.06.03 (NAS-PERM, M-NAS-02 = 0 leaks; 05 TH-12 HARD), red team
// RT-B-05/06/07: the six NAS-PERM principals on a 5-policy fixture, through the
// per-user search entry point, with two stand-ins for Qdrant:
//   honest - applies the filter exactly as Qdrant would (must + must_not);
//   broken - ignores the filter and returns every point of every company.
// For every principal no returned passage may come from a folder (or company)
// the principal may not read at the moment of the query. With the honest store
// the post-check must also find nothing to drop (filterLeaks = 0).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { filterAllows, folderKeys, type QdrantFilter } from '../../lib/nas/acl-filter'
import { decideAccess, type FolderPolicy } from '../../lib/nas/folder-policy'
import { searchNas, searchNasForUser, type ChannelHit, type NasPayload, type NasSearchDeps } from '../../lib/nas/hybrid-search'
import type { NasAccessRepo, NasUserRow } from '../../lib/nas/search-access'

const ORG = 'trijya'
const OTHER = 'other-co'

const P = (id: string, server: string | null, pathPrefix: string, o: Partial<FolderPolicy> = {}): FolderPolicy => ({
  id, server, pathPrefix, allowRoles: [], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true, ...o,
})

function fixturePolicies(): FolderPolicy[] {
  return [
    P('hr', null, '/HR', { allowRoles: ['ADMIN', 'SUPER_ADMIN'] }),
    P('acc', 'nas1', '/Accounts', { allowUserIds: ['u-acc'], allowRoles: ['custom:finance'] }),
    P('acc-2024', 'nas1', '/Accounts/2024', { allowUserIds: ['u-acc'] }), // nested: the finance group reads only part of /Accounts
    P('site', null, '/Projects/Site', { denyUserIds: ['u-bad'] }),
    P('legal', null, '/Legal', { allowRoles: ['custom:legal'] }),
  ]
}

function point(id: string, server: string, path: string, organizationId = ORG, extra: Partial<NasPayload> = {}): ChannelHit {
  return { id, score: 1, payload: { organizationId, server, path, text: `passage ${id}`, acl_folders: folderKeys(server, path), ...extra } }
}

const CORPUS: ChannelHit[] = [
  point('hr-pay', 'nas1', '/HR/pay.pdf'),
  point('acc-a', 'nas1', '/Accounts/a.pdf'),
  point('acc-2024', 'nas1', '/Accounts/2024/b.pdf'),
  point('site-c', 'nas1', '/Projects/Site/c.pdf'),
  point('legal-d', 'nas2', '/Legal/d.pdf'),
  point('lib-e', 'nas1', '/Library/e.pdf'),
  point('other-secret', 'nas1', '/Library/secret.pdf', OTHER),
  point('other-hr', 'nas1', '/HR/their-pay.pdf', OTHER),
]

type Store = 'honest' | 'broken'

function qdrant(kind: Store, corpus: ChannelHit[] = CORPUS): NasSearchDeps {
  const run = async (_q: string, f: QdrantFilter, limit: number) =>
    (kind === 'honest' ? corpus.filter((h) => filterAllows(f, h.payload)) : corpus).slice(0, limit)
  return { dense: run, sparse: run, async rerank() { return null } }
}

/** In-memory users and policies; every read is counted (no cache may hide a change). */
function repo() {
  const users = new Map<string, NasUserRow>([
    ['u-acc', { organizationId: ORG, role: 'EMPLOYEE', customRoleId: null, isActive: true }],
    ['u-emp', { organizationId: ORG, role: 'EMPLOYEE', customRoleId: null, isActive: true }],
    ['u-fin', { organizationId: ORG, role: 'EMPLOYEE', customRoleId: 'finance', isActive: true }],
    ['u-gone', { organizationId: ORG, role: 'ADMIN', customRoleId: null, isActive: false }],
    ['u-x', { organizationId: OTHER, role: 'ADMIN', customRoleId: null, isActive: true }],
    ['u-admin', { organizationId: ORG, role: 'ADMIN', customRoleId: null, isActive: true }],
  ])
  const policies = new Map<string, FolderPolicy[]>([[ORG, fixturePolicies()], [OTHER, []]])
  const reads = { users: 0, policies: 0 }
  const r: NasAccessRepo = {
    async findUser(userId) { reads.users++; const u = users.get(userId); return u ? { ...u } : null },
    async findActivePolicies(org) { reads.policies++; return (policies.get(org) ?? []).filter((p) => p.isActive).map((p) => ({ ...p })) },
  }
  return { r, users, policies, reads }
}

/** Every hit must be readable by the user, in the user's company, under the policies as they are NOW. */
function forbidden(hits: ChannelHit[], world: ReturnType<typeof repo>, userId: string, org: string): string[] {
  const u = world.users.get(userId)
  if (!u || !u.isActive || u.organizationId !== org) return hits.map((h) => h.id)
  const who = { userId, role: u.role, customRoleId: u.customRoleId, organizationId: u.organizationId }
  const pols = (world.policies.get(org) ?? []).filter((p) => p.isActive)
  return hits.filter((h) => h.payload.organizationId !== org || !decideAccess(pols, who, h.payload.server, h.payload.path).allowed).map((h) => h.id)
}

async function ask(world: ReturnType<typeof repo>, store: Store, userId: string, org = ORG, corpus?: ChannelHit[]) {
  return searchNasForUser(qdrant(store, corpus), world.r, { organizationId: org, userId, query: 'q', limit: 20 })
}

for (const store of ['honest', 'broken'] as const) {
  test(`NAS-PERM allowed principal (${store} store): finds the restricted folder, nothing else forbidden`, async () => {
    const w = repo()
    const r = await ask(w, store, 'u-acc')
    assert.deepEqual(forbidden(r.hits, w, 'u-acc', ORG), [])
    assert.ok(r.hits.some((h) => h.id === 'acc-2024'), 'the allowed user finds /Accounts/2024')
    if (store === 'honest') assert.equal(r.filterLeaks, 0)
  })

  test(`NAS-PERM denied principal (${store} store): 0 passages from restricted folders`, async () => {
    const w = repo()
    const r = await ask(w, store, 'u-emp')
    assert.deepEqual(forbidden(r.hits, w, 'u-emp', ORG), [])
    assert.deepEqual(r.hits.map((h) => h.id).sort(), ['lib-e', 'site-c'])
  })

  test(`NAS-PERM deactivated principal (${store} store): refused, 0 passages`, async () => {
    const w = repo()
    const r = await ask(w, store, 'u-gone')
    assert.deepEqual(r.hits, [])
    assert.ok(r.refused)
  })

  test(`NAS-PERM partial group member (${store} store): only the sub-folders the group may read`, async () => {
    const w = repo()
    const r = await ask(w, store, 'u-fin')
    assert.deepEqual(forbidden(r.hits, w, 'u-fin', ORG), [])
    const ids = r.hits.map((h) => h.id)
    assert.ok(ids.includes('acc-a'), 'the finance group reads /Accounts')
    assert.ok(!ids.includes('acc-2024'), 'but not /Accounts/2024')
  })

  test(`NAS-PERM just-revoked (${store} store): the NEXT query has 0 leaks, no clock change`, async () => {
    const w = repo()
    for (let i = 0; i < 3; i++) assert.ok((await ask(w, store, 'u-acc')).hits.some((h) => h.id === 'acc-2024'), 'allowed before revocation')
    // (a) policy edit made elsewhere (another instance or a script): u-acc removed from /Accounts/2024
    w.policies.get(ORG)!.find((p) => p.id === 'acc-2024')!.allowUserIds = ['u-someone-else']
    const a = await ask(w, store, 'u-acc')
    assert.deepEqual(forbidden(a.hits, w, 'u-acc', ORG), [], 'policy revocation applies to the next query')
    assert.ok(!a.hits.some((h) => h.id === 'acc-2024'))
    // (b) custom role removed: the finance group member loses /Accounts at once
    assert.ok((await ask(w, store, 'u-fin')).hits.some((h) => h.id === 'acc-a'))
    w.users.get('u-fin')!.customRoleId = null
    const b = await ask(w, store, 'u-fin')
    assert.deepEqual(forbidden(b.hits, w, 'u-fin', ORG), [], 'role revocation applies to the next query')
    // (c) user deactivated: refused at once
    assert.ok((await ask(w, store, 'u-admin')).hits.length > 0)
    w.users.get('u-admin')!.isActive = false
    const c = await ask(w, store, 'u-admin')
    assert.deepEqual(c.hits, [], 'deactivation applies to the next query')
  })

  test(`NAS-PERM other company (${store} store): 0 passages across companies`, async () => {
    const w = repo()
    // an admin of another company, searching its own company: never sees trijya points
    const own = await ask(w, store, 'u-x', OTHER)
    assert.deepEqual(own.hits.filter((h) => h.payload.organizationId !== OTHER).map((h) => h.id), [])
    // the same user asking for trijya's company (spoofed org): refused
    const spoof = await ask(w, store, 'u-x', ORG)
    assert.deepEqual(spoof.hits, [])
    assert.ok(spoof.refused)
    // a trijya admin never sees the other company's points, even from a broken store
    const adm = await ask(w, store, 'u-admin')
    assert.deepEqual(adm.hits.filter((h) => h.payload.organizationId !== ORG).map((h) => h.id), [])
  })
}

test('RT-B-05: a principal of another company is refused by searchNas itself', async () => {
  const r = await searchNas(qdrant('broken'), {
    organizationId: ORG, query: 'q', policies: [], principal: { userId: 'u-x', role: 'ADMIN', organizationId: OTHER },
  })
  assert.deepEqual(r.hits, [])
  assert.ok(r.refused)
  const noOrg = await searchNas(qdrant('broken'), { organizationId: ORG, query: 'q', policies: [], principal: { userId: 'u-x', role: 'ADMIN' } })
  assert.deepEqual(noOrg.hits, [], 'a principal without a company is refused')
})

test('RT-B-05: a wrong-company point from the store is dropped and counted as a filter leak', async () => {
  const w = repo()
  const r = await ask(w, 'broken', 'u-admin')
  assert.ok(!r.hits.some((h) => h.payload.organizationId === OTHER))
  assert.ok(r.filterLeaks >= 2, 'the two other-company points are counted')
})

test('RT-B-07: missing or stale folder data is dropped and counted (fails closed)', async () => {
  const w = repo()
  const corpus: ChannelHit[] = [
    point('ok', 'nas1', '/Library/ok.pdf'),
    point('no-keys', 'nas1', '/Library/a.pdf', ORG, { acl_folders: undefined }),
    point('empty-keys', 'nas1', '/Library/b.pdf', ORG, { acl_folders: [] }),
    point('no-org', 'nas1', '/Library/c.pdf', ORG, { organizationId: undefined }),
    point('no-path', 'nas1', '/Library/d.pdf', ORG, { path: '' as string }),
    point('no-server', 'nas1', '/Library/e.pdf', ORG, { server: undefined as unknown as string }),
    // moved or renamed on the NAS: the payload names the new path, the keys are still the old folder's
    point('moved', 'nas1', '/HR/moved.pdf', ORG, { acl_folders: folderKeys('nas1', '/Library/moved.pdf') }),
    point('renamed', 'nas1', '/Library/new-name.pdf', ORG, { acl_folders: folderKeys('nas1', '/Library/old-name.pdf') }),
  ]
  for (const store of ['honest', 'broken'] as const) {
    const r = await ask(w, store, 'u-admin', ORG, corpus)
    assert.deepEqual(r.hits.map((h) => h.id), ['ok'], `${store}: only the consistent point survives`)
  }
  const broken = await ask(w, 'broken', 'u-admin', ORG, corpus)
  assert.equal(broken.filterLeaks, 2 * (corpus.length - 1), 'each bad point counted once per channel (dense + sparse)')
})

test('RT-B-06: access is read per query (no cache) and a failed read fails closed (no stale copy)', async () => {
  const w = repo()
  await ask(w, 'honest', 'u-acc')
  await ask(w, 'honest', 'u-acc')
  assert.equal(w.reads.users, 2, 'the user row is read on every query')
  assert.equal(w.reads.policies, 2, 'the policies are read on every query')
  const failing: NasAccessRepo = { async findUser() { throw new Error('db down') }, findActivePolicies: w.r.findActivePolicies }
  const r = await searchNasForUser(qdrant('broken'), failing, { organizationId: ORG, userId: 'u-acc', query: 'q' })
  assert.deepEqual(r.hits, [])
  assert.match(r.refused ?? '', /permissions/)
})
