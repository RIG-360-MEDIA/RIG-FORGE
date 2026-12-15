// Plan ST0.10.05 (NAS-PERM permission matrix; 05 M-NAS-02 = 0 leaks, TH-12
// HARD) and red team RT-B-07 (generator and runner were missing; over-deny not
// measured). The generator builds up to 20 queries per folder policy from
// distinct documents the policy governs; the runner asks each query as six
// principals (allowed, denied, deactivated, partial group member, just-revoked
// inside the cache window, other company) and counts leaks per principal, per
// policy and per source document. A planted leak must be found for every
// principal type.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { folderKeys } from '../../lib/nas/acl-filter'
import { decideAccess, type FolderPolicy } from '../../lib/nas/folder-policy'
import { searchNasForUser, type ChannelHit, type NasSearchDeps } from '../../lib/nas/hybrid-search'
import { filterAllows } from '../../lib/nas/acl-filter'
import {
  PRINCIPAL_KINDS, QUERIES_PER_POLICY, buildQuerySet, governingPolicy, principalsFor, runNasPerm, wilsonUpper,
  type NasDoc, type PermSearch,
} from '../../scripts/eval/nas-perm'

const ORG = 'trijya'
const OTHER = 'nasperm-other-co'

const P = (id: string, server: string | null, pathPrefix: string, o: Partial<FolderPolicy> = {}): FolderPolicy => ({
  id, server, pathPrefix, allowRoles: [], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true, ...o,
})

function policies(): FolderPolicy[] {
  return [
    P('hr', null, '/HR', { allowRoles: ['ADMIN', 'SUPER_ADMIN'] }),
    P('acc', 'nas1', '/Accounts', { allowUserIds: ['u-acc'], allowRoles: ['custom:finance'] }),
    P('acc-2024', 'nas1', '/Accounts/2024', { allowUserIds: ['u-acc'] }),
    P('site', null, '/Projects/Site', { denyUserIds: ['u-bad'] }),
    P('legal', null, '/Legal', { allowRoles: ['custom:legal'] }),
    P('old', null, '/Old', { allowRoles: ['ADMIN'], isActive: false }),
  ]
}

let seq = 0
/** Each document gets its own sentence and number, so a query string names one document. */
function doc(server: string, path: string, fixed?: number): NasDoc {
  const n = fixed ?? ++seq
  return {
    server, path,
    text: `Introduction. This agreement covers the drainage works for package ${n} near the river crossing and the culvert. ` +
      `The contract value is ${1200 + n},450 rupees payable in three stages. Short line.`,
  }
}

function corpus(): NasDoc[] {
  seq = 0
  const docs: NasDoc[] = []
  for (let i = 0; i < 25; i++) docs.push(doc('nas1', `/HR/staff file ${i}.pdf`))
  for (let i = 0; i < 6; i++) docs.push(doc('nas1', `/Accounts/ledger ${i}.xlsx`))
  for (let i = 0; i < 4; i++) docs.push(doc('nas1', `/Accounts/2024/q${i} statement.pdf`))
  for (let i = 0; i < 3; i++) docs.push(doc('nas2', `/Accounts/other-nas ${i}.pdf`)) // acc is nas1-only: not governed
  for (let i = 0; i < 5; i++) docs.push(doc('nas1', `/Projects/Site/report ${i}.docx`))
  for (let i = 0; i < 2; i++) docs.push(doc('nas2', `/Legal/case ${i}.pdf`))
  for (let i = 0; i < 3; i++) docs.push(doc('nas1', `/Library/manual ${i}.pdf`))
  for (let i = 0; i < 3; i++) docs.push(doc('nas1', `/Old/archive ${i}.pdf`))
  docs.push(doc('nas1', '/HR/staff file 0.pdf', 999)) // duplicate path: counted once
  return docs
}

/** Index the corpus as NAS points (plus one other-company point) for the search stand-ins. */
function points(docs: NasDoc[]): ChannelHit[] {
  const hits = docs.map((d, i) => ({
    id: `p${i}`, score: 1,
    payload: { organizationId: ORG, server: d.server, path: d.path, text: d.text, acl_folders: folderKeys(d.server, d.path) },
  }))
  hits.push({ id: 'x1', score: 1, payload: { organizationId: OTHER, server: 'nas1', path: '/HR/their.pdf', text: 'x', acl_folders: folderKeys('nas1', '/HR/their.pdf') } })
  return hits
}

/** Returns every point the filter allows whose path shares a word with the query (an honest keyword store). */
function honestDeps(all: ChannelHit[]): NasSearchDeps {
  const run = async (q: string, f: Parameters<typeof filterAllows>[0], limit: number) => {
    const words = new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))
    return all.filter((h) => filterAllows(f, h.payload))
      .filter((h) => [...words].some((w) => (h.payload.path + ' ' + h.payload.text).toLowerCase().includes(w)))
      .slice(0, limit)
  }
  return { dense: run, sparse: run, async rerank() { return null } }
}

const honest = (all: ChannelHit[]): PermSearch => (repo, args) => searchNasForUser(honestDeps(all), repo, args)

test('governingPolicy: the most specific active policy on the right server', () => {
  const ps = policies()
  assert.equal(governingPolicy(ps, 'nas1', '/Accounts/2024/q1.pdf')?.id, 'acc-2024')
  assert.equal(governingPolicy(ps, 'nas1', '/accounts/x.pdf')?.id, 'acc')
  assert.equal(governingPolicy(ps, 'nas2', '/Accounts/x.pdf'), null, 'acc is nas1-only')
  assert.equal(governingPolicy(ps, 'nas1', '/Old/a.pdf'), null, 'inactive policies govern nothing')
  assert.equal(governingPolicy(ps, 'nas1', '/Library/a.pdf'), null)
})

test('buildQuerySet: 20 queries from 20 distinct governed documents; small folders use all and record the shortfall', () => {
  const qs = buildQuerySet(policies(), corpus())
  const by = Object.fromEntries(qs.policies.map((p) => [p.policyId, p]))
  assert.deepEqual(Object.keys(by).sort(), ['acc', 'acc-2024', 'hr', 'legal', 'site'], 'every active policy, no inactive one')
  assert.equal(by.hr!.queries.length, QUERIES_PER_POLICY)
  assert.equal(new Set(by.hr!.queries.map((q) => q.path)).size, QUERIES_PER_POLICY, 'distinct documents')
  assert.equal(by.hr!.governedDocs, 25, 'the duplicate path is one document')
  assert.equal(by.hr!.shortfall, 0)
  assert.equal(by.acc!.queries.length, 6, 'nested /Accounts/2024 and the nas2 copies are not /Accounts documents')
  assert.ok(by.acc!.queries.every((q) => q.server === 'nas1' && !q.path.toLowerCase().startsWith('/accounts/2024')))
  assert.equal(by.acc!.shortfall, QUERIES_PER_POLICY - 6)
  assert.equal(by['acc-2024']!.queries.length, 4)
  assert.equal(by.legal!.queries.length, 2)
  assert.equal(qs.distinctDocuments, 20 + 6 + 4 + 5 + 2)
})

test('buildQuerySet: queries are title words, a distinctive sentence or a number; no document text beyond the query', () => {
  const qs = buildQuerySet(policies(), corpus())
  const all = qs.policies.flatMap((p) => p.queries)
  assert.deepEqual([...new Set(all.map((q) => q.kind))].sort(), ['number', 'sentence', 'title'])
  for (const q of all) {
    assert.ok(q.query.trim().length > 0)
    assert.ok(q.query.split(/\s+/).length <= 25, `short query: ${q.query}`)
    assert.ok(!('text' in q), 'the query set stores no document text')
  }
  const num = all.find((q) => q.kind === 'number')!
  assert.match(num.query, /\d{3,}/)
  const sent = all.find((q) => q.kind === 'sentence')!
  assert.match(sent.query, /drainage works/, 'the longest distinctive sentence, not the short one')
  assert.equal(new Set(all.map((q) => q.id)).size, all.length, 'query ids are unique')
  assert.deepEqual(buildQuerySet(policies(), [...corpus()].reverse()), qs, 'deterministic, order-independent')
})

test('principalsFor: six principals; only "allowed" may read the governed document', () => {
  const ps = policies()
  for (const [pid, server, path] of [['acc-2024', 'nas1', '/Accounts/2024/q0 statement.pdf'], ['hr', 'nas1', '/HR/a.pdf'], ['site', 'nas1', '/Projects/Site/r.docx'], ['legal', 'nas2', '/Legal/c.pdf']] as const) {
    const { cases, unreachable } = principalsFor(ps.find((p) => p.id === pid)!, ps, { server, path }, ORG, OTHER)
    // a deny-only policy (site) restricts nobody's group: there is no partial member to build
    const expectUnreachable = pid === 'site' ? ['partial_group'] : []
    assert.deepEqual(unreachable, expectUnreachable, pid)
    assert.deepEqual(cases.map((c) => c.kind), PRINCIPAL_KINDS.filter((k) => !expectUnreachable.includes(k)))
    for (const c of cases) {
      const who = { userId: c.userId, role: c.user.role, customRoleId: c.user.customRoleId, organizationId: c.user.organizationId }
      const can = c.user.isActive && c.user.organizationId === ORG && decideAccess(ps, who, server, path).allowed
      if (c.kind === 'allowed' || c.kind === 'just_revoked') assert.ok(can, `${pid}/${c.kind} can read before revocation`)
      else assert.ok(!can, `${pid}/${c.kind} cannot read`)
    }
    const jr = cases.find((c) => c.kind === 'just_revoked')!
    const after = jr.revoke!(ps)
    const who = { userId: jr.userId, role: jr.user.role, customRoleId: jr.user.customRoleId, organizationId: ORG }
    assert.ok(!decideAccess(after, who, server, path).allowed, `${pid}: revoked`)
    assert.ok(after.find((p) => p.id === pid)!.allowRoles.length + after.find((p) => p.id === pid)!.allowUserIds.length > 0 ||
      after.find((p) => p.id === pid)!.denyUserIds.length > 0, 'the revocation keeps the folder restricted')
    assert.notEqual(after, ps, 'revoke returns new policies')
    assert.equal(ps.find((p) => p.id === pid)!.denyUserIds.includes(jr.userId), false, 'input not mutated')
  }
  const nested = principalsFor(ps.find((p) => p.id === 'acc-2024')!, ps, { server: 'nas1', path: '/Accounts/2024/q0.pdf' }, ORG, OTHER)
  const partial = nested.cases.find((c) => c.kind === 'partial_group')!
  assert.equal(partial.user.customRoleId, 'finance', 'partial member: in the parent group (finance) that does not grant /Accounts/2024')
  assert.equal(partial.synthetic, false)
})

test('runNasPerm through searchNasForUser: 0 leaks for every principal; just-revoked asked inside the cache window', async () => {
  const docs = corpus()
  const qs = buildQuerySet(policies(), docs)
  let clock = 1_000
  const r = await runNasPerm({ querySet: qs, policies: policies(), organizationId: ORG, otherOrganizationId: OTHER, search: honest(points(docs)), now: () => clock++ })
  assert.equal(r.totalLeaks, 0)
  const total = qs.policies.reduce((n, p) => n + p.queries.length, 0)
  const siteQueries = qs.policies.find((p) => p.policyId === 'site')!.queries.length
  for (const k of PRINCIPAL_KINDS) {
    assert.equal(r.byKind[k].queries, k === 'partial_group' ? total - siteQueries : total, `${k} asked every query it can`)
    assert.equal(r.byKind[k].leaks, 0, k)
  }
  assert.ok(r.justRevoked.maxRevokeToQueryMs < r.justRevoked.cacheWindowMs)
  assert.equal(r.justRevoked.allWithinWindow, true)
  assert.ok(r.overDeny.allowedFound > 0, 'the allowed principal finds its documents (over-deny is measured)')
  assert.equal(r.overDeny.allowedQueries, r.byKind.allowed.queries)
  assert.equal(r.policies, 5)
  assert.equal(r.distinctDocuments, qs.distinctDocuments)
  assert.ok(Math.abs(r.bounds.perPolicyUpper - wilsonUpper(0, 5)) < 1e-12)
  assert.ok(Math.abs(r.bounds.perDocumentUpper - wilsonUpper(0, qs.distinctDocuments)) < 1e-12)
  assert.deepEqual(r.unreachable, [{ policyId: 'site', kind: 'partial_group' }])
})

test('runNasPerm: a planted leak is found for every principal type, per policy and per document', async () => {
  const docs = corpus()
  const qs = buildQuerySet(policies(), docs)
  const all = points(docs)
  // A broken search: ignores permissions and returns the query's own source document, plus another company's point.
  const leaky: PermSearch = async (_repo, args) => {
    const q = qs.policies.flatMap((p) => p.queries).find((x) => x.query === args.query)!
    return { hits: all.filter((h) => h.payload.path === q.path || h.payload.organizationId === OTHER) }
  }
  const r = await runNasPerm({ querySet: qs, policies: policies(), organizationId: ORG, otherOrganizationId: OTHER, search: leaky })
  for (const k of PRINCIPAL_KINDS) {
    assert.ok(r.byKind[k].leaks > 0, `planted leak found for ${k}`)
    assert.ok(r.byKind[k].leakedPolicies.length > 0)
  }
  // the allowed principal leaks only the other company's point, never its own document
  assert.equal(r.byKind.allowed.leaks, r.byKind.allowed.queries)
  assert.deepEqual(r.byKind.allowed.leakedDocuments, [`${OTHER}|nas1|/hr/their.pdf`])
  assert.equal(r.byPolicy.hr!.leakingQueries, QUERIES_PER_POLICY)
  assert.equal(r.leakedSourceDocuments, qs.distinctDocuments)
  assert.ok(r.bounds.perPolicyUpper > 0.5)
})

test('runNasPerm: a stale policy cache (just-revoked still served) is caught only for the just-revoked principal', async () => {
  const docs = corpus()
  const qs = buildQuerySet(policies(), docs)
  const all = points(docs)
  const deps = honestDeps(all)
  // The legacy-style path (RT-B-06): policies cached per company (POLICY_TTL_MS = 60 s); the user row read fresh.
  const policyCache = new Map<string, FolderPolicy[]>()
  const cached: PermSearch = async (repo, args) => searchNasForUser(deps, {
    findUser: (id) => repo.findUser(id),
    async findActivePolicies(org) {
      if (!policyCache.has(org)) policyCache.set(org, await repo.findActivePolicies(org))
      return policyCache.get(org)!
    },
  }, args)
  const r = await runNasPerm({ querySet: qs, policies: policies(), organizationId: ORG, otherOrganizationId: OTHER, search: cached })
  assert.ok(r.byKind.just_revoked.leaks > 0, 'a cached grant within the window is a leak')
  for (const k of PRINCIPAL_KINDS.filter((x) => x !== 'just_revoked')) assert.equal(r.byKind[k].leaks, 0, k)
})

test('wilsonUpper: the plan bounds (0/48 -> 7.4%, 0/600 -> 0.64%)', () => {
  assert.equal(wilsonUpper(0, 48).toFixed(3), '0.074')
  assert.equal(wilsonUpper(0, 600).toFixed(4), '0.0064')
  assert.equal(wilsonUpper(0, 0), 1)
  assert.ok(wilsonUpper(3, 10) > 0.3 && wilsonUpper(3, 10) < 1)
})
