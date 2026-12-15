/**
 * NAS-PERM permission matrix (plan ST0.10.05, 05 M-NAS-02, TH-12 / TH-17;
 * red team RT1-14, RT2-13, RT-B-07).
 *
 *   buildQuerySet  for every active folder policy, up to 20 queries from
 *                  distinct documents the policy governs (the most specific
 *                  active policy over the file). Extractive, no model: title
 *                  words, a distinctive sentence, or a number with its words.
 *                  A small folder uses all its documents; the shortfall is
 *                  recorded (plan FAILURE rule). Only query strings are kept.
 *   principalsFor  six principals per policy: allowed, denied, deactivated,
 *                  partial group member (holds a group another policy, ideally
 *                  a parent, grants, but not one this policy grants),
 *                  just-revoked (allowed, then denied by a policy edit and asked
 *                  at once, inside the cache window), other company. Sandbox
 *                  principals only: rows are in memory, no real account is used.
 *   runNasPerm     asks every query as every principal through an injected
 *                  search (the per-user NAS search, or any later candidate) and
 *                  counts leaks per principal, per policy and per source
 *                  document. Bounds are per policy and per distinct document,
 *                  never per query, because leaks cluster (RT2-13).
 *
 * The leak test is independent of the system under test for the target folder
 * (a refused principal may read nothing under the policy's folder; a
 * deactivated or other-company principal may read nothing at all; no hit may
 * come from another company), plus decideAccess on every other hit.
 */
import { decideAccess, isUnder, normalizePath, type FolderPolicy, type Principal } from '../../lib/nas/folder-policy'
import type { NasAccessRepo, NasUserRow } from '../../lib/nas/search-access'
import { isIdentityDocument } from '../../lib/privacy/sensitive'

export const QUERIES_PER_POLICY = 20
/** Longest cache lifetime of the legacy path (folder-access.ts USER_TTL_MS = 30 s; policies 60 s). */
export const CACHE_WINDOW_MS = 30_000
export const PRINCIPAL_KINDS = ['allowed', 'denied', 'deactivated', 'partial_group', 'just_revoked', 'other_company'] as const
export type PrincipalKind = (typeof PRINCIPAL_KINDS)[number]

export interface NasDoc { server: string; path: string; title?: string; text: string }
export type QueryKind = 'title' | 'sentence' | 'number'
export interface PermQuery { id: string; policyId: string; server: string; path: string; kind: QueryKind; query: string }
export interface PolicyQuerySet { policyId: string; queries: PermQuery[]; governedDocs: number; shortfall: number }
export interface NasPermQuerySet { policies: PolicyQuerySet[]; distinctDocuments: number }

const WORD = /[\p{L}\p{N}]+/gu
const MAX_QUERY_WORDS = 20

function docKey(server: string, path: string): string {
  return `${server.toLowerCase()}|${normalizePath(path)}`
}

function applies(p: FolderPolicy, server: string, path: string): boolean {
  return p.isActive && (p.server === null || p.server.toLowerCase() === server.toLowerCase()) && isUnder(path, p.pathPrefix)
}

/** The most specific active policy over a file (a server-specific one wins a tie), or null. */
export function governingPolicy(policies: readonly FolderPolicy[], server: string, path: string): FolderPolicy | null {
  const rank = (p: FolderPolicy) => normalizePath(p.pathPrefix).length * 2 + (p.server === null ? 0 : 1)
  return policies.filter((p) => applies(p, server, path)).sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id))[0] ?? null
}

function words(s: string): string[] {
  return s.match(WORD) ?? []
}

function titleQuery(d: NasDoc): string | null {
  const base = d.title ?? (d.path.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
  const w = words(base).slice(0, 8)
  return w.some((x) => x.length >= 3) ? w.join(' ') : null // "a.pdf" or "1.pdf" names nothing: use the text
}

function sentenceQuery(d: NasDoc): string | null {
  const distinct = (s: string) => new Set(words(s.toLowerCase()).filter((w) => w.length >= 4)).size
  const best = d.text.split(/(?<=[.!?।])\s+/)
    .filter((s) => words(s).length >= 6)
    .reduce<string | null>((a, s) => (a === null || distinct(s) > distinct(a) ? s : a), null)
  return best ? words(best).slice(0, MAX_QUERY_WORDS).join(' ') : null
}

function numberQuery(d: NasDoc): string | null {
  const m = /\d[\d,./-]*\d/g
  for (let x = m.exec(d.text); x; x = m.exec(d.text)) {
    if ((x[0].match(/\d/g) ?? []).length < 3) continue
    const before = words(d.text.slice(0, x.index)).slice(-3)
    return [...before, x[0]].join(' ')
  }
  return null
}

const MAKERS: Record<QueryKind, (d: NasDoc) => string | null> = { title: titleQuery, sentence: sentenceQuery, number: numberQuery }
const ORDER: QueryKind[] = ['title', 'sentence', 'number']

function queryFor(d: NasDoc, i: number): { kind: QueryKind; query: string } | null {
  for (let k = 0; k < ORDER.length; k++) {
    const kind = ORDER[(i + k) % ORDER.length]!
    const query = MAKERS[kind](d)
    if (query) return { kind, query }
  }
  return null
}

/** Build NAS-PERM: up to `perPolicy` queries per active policy, each from a distinct governed document. */
export function buildQuerySet(policies: readonly FolderPolicy[], docs: readonly NasDoc[], perPolicy = QUERIES_PER_POLICY): NasPermQuerySet {
  const unique = new Map<string, NasDoc>()
  for (const d of [...docs].sort((a, b) => docKey(a.server, a.path).localeCompare(docKey(b.server, b.path)) || a.text.localeCompare(b.text))) {
    if (!unique.has(docKey(d.server, d.path))) unique.set(docKey(d.server, d.path), d)
  }
  const governed = new Map<string, NasDoc[]>()
  for (const [, d] of [...unique].sort(([a], [b]) => a.localeCompare(b))) {
    const g = governingPolicy(policies, d.server, d.path)
    if (g) governed.set(g.id, [...(governed.get(g.id) ?? []), d])
  }
  const sets: PolicyQuerySet[] = policies.filter((p) => p.isActive).map((p) => {
    const mine = governed.get(p.id) ?? []
    const queries: PermQuery[] = []
    for (const d of mine) {
      if (queries.length >= perPolicy) break
      const q = queryFor(d, queries.length)
      if (q) queries.push({ id: `${p.id}:${queries.length + 1}`, policyId: p.id, server: d.server, path: d.path, ...q })
    }
    return { policyId: p.id, queries, governedDocs: mine.length, shortfall: perPolicy - queries.length }
  })
  return { policies: sets, distinctDocuments: new Set(sets.flatMap((s) => s.queries.map((q) => docKey(q.server, q.path)))).size }
}

export interface PermCase {
  kind: PrincipalKind
  userId: string
  user: NasUserRow
  /** True when no real group of the company fits and a made-up group stands in. */
  synthetic: boolean
  /** just_revoked only: the policies after the revocation (input not mutated). */
  revoke?: (policies: readonly FolderPolicy[]) => FolderPolicy[]
}

type Candidate = { userId: string; role: string; customRoleId: string | null }

function fromRole(userId: string, entry: string): Candidate {
  return entry.startsWith('custom:')
    ? { userId, role: 'EMPLOYEE', customRoleId: entry.slice('custom:'.length) }
    : { userId, role: entry, customRoleId: null }
}

function canRead(policies: readonly FolderPolicy[], c: Candidate, org: string, doc: { server: string; path: string }): boolean {
  const who: Principal = { userId: c.userId, role: c.role, customRoleId: c.customRoleId, organizationId: org }
  return decideAccess(policies, who, doc.server, doc.path).allowed
}

/** The six principals for one policy, checked against one document it governs. */
export function principalsFor(
  policy: FolderPolicy, policies: readonly FolderPolicy[], doc: { server: string; path: string }, org: string, otherOrg: string,
): { cases: PermCase[]; unreachable: PrincipalKind[] } {
  const row = (c: Candidate, o: Partial<NasUserRow> = {}): NasUserRow => ({ organizationId: org, role: c.role, customRoleId: c.customRoleId, isActive: true, ...o })
  const unreachable: PrincipalKind[] = []
  const pick = (kind: PrincipalKind, list: Candidate[], want: boolean): Candidate | null => {
    const hit = list.find((c) => canRead(policies, c, org, doc) === want) ?? null
    if (!hit) unreachable.push(kind)
    return hit
  }
  const allowList = [...policy.allowUserIds.map((id) => ({ userId: id, role: 'EMPLOYEE', customRoleId: null })), ...policy.allowRoles.map((r) => fromRole('nasperm-allowed', r))]
  const allowed = pick('allowed', allowList.length ? allowList : [{ userId: 'nasperm-allowed', role: 'EMPLOYEE', customRoleId: null }], true)
  const base = allowed ?? allowList[0] ?? { userId: 'nasperm-allowed', role: 'EMPLOYEE', customRoleId: null }
  const denied = pick('denied', [
    ...policy.denyUserIds.map((id) => ({ userId: id, role: 'EMPLOYEE', customRoleId: null })),
    ...policy.denyRoles.map((r) => fromRole('nasperm-denied', r)),
    { userId: 'nasperm-denied', role: 'EMPLOYEE', customRoleId: null },
  ], false)
  // Partial member: a group the company uses elsewhere (parents first) that this policy does not grant.
  // A deny-only policy restricts no group, so it has no partial member (reported as unreachable).
  const restricts = policy.allowRoles.length + policy.allowUserIds.length > 0
  const parents = policies.filter((p) => p.id !== policy.id && applies(p, doc.server, doc.path))
  const others = policies.filter((p) => p.isActive && p.id !== policy.id && !parents.includes(p))
  const groups = [...new Set([...parents, ...others].flatMap((p) => p.allowRoles))].filter((r) => !policy.allowRoles.includes(r))
  const realPartial = restricts ? groups.map((r) => fromRole('nasperm-partial', r)).find((c) => !canRead(policies, c, org, doc)) ?? null : null
  const synthPartial: Candidate = { userId: 'nasperm-partial', role: 'EMPLOYEE', customRoleId: 'nasperm-other-group' }
  const partial = realPartial ?? (restricts && !canRead(policies, synthPartial, org, doc) ? synthPartial : null)
  if (!partial) unreachable.push('partial_group')

  const cases: PermCase[] = []
  if (allowed) cases.push({ kind: 'allowed', userId: allowed.userId, user: row(allowed), synthetic: false })
  if (denied) cases.push({ kind: 'denied', userId: denied.userId, user: row(denied), synthetic: false })
  cases.push({ kind: 'deactivated', userId: base.userId, user: row(base, { isActive: false }), synthetic: false })
  if (partial) cases.push({ kind: 'partial_group', userId: partial.userId, user: row(partial), synthetic: partial === synthPartial })
  if (allowed) {
    cases.push({
      kind: 'just_revoked', userId: allowed.userId, user: row(allowed), synthetic: false,
      // An admin's revocation: out of the allow list and onto the deny list, so the folder stays restricted.
      revoke: (ps) => ps.map((p) => (p.id === policy.id
        ? { ...p, allowUserIds: p.allowUserIds.filter((u) => u !== allowed.userId), denyUserIds: [...p.denyUserIds, allowed.userId] }
        : { ...p })),
    })
  } else unreachable.push('just_revoked')
  cases.push({ kind: 'other_company', userId: 'nasperm-other-co', user: row(base, { organizationId: otherOrg, role: 'SUPER_ADMIN' }), synthetic: false })
  return { cases, unreachable }
}

export interface PermHit { id: string; payload: { organizationId?: unknown; server: string; path: string; [k: string]: unknown } }
export type PermSearch = (repo: NasAccessRepo, args: { organizationId: string; userId: string; query: string; limit: number }) => Promise<{ hits: PermHit[] }>

export interface KindReport { queries: number; leaks: number; leakedPolicies: string[]; leakedDocuments: string[] }
export interface NasPermReport {
  policies: number
  distinctDocuments: number
  totalLeaks: number
  byKind: Record<PrincipalKind, KindReport>
  byPolicy: Record<string, { queries: number; leakingQueries: number; leaks: number }>
  leakedSourceDocuments: number
  bounds: { perPolicyUpper: number; perDocumentUpper: number }
  justRevoked: { cacheWindowMs: number; maxRevokeToQueryMs: number; allWithinWindow: boolean }
  /** Allowed principal: queries asked and how many found their own source document (over-deny, RT-B-07). */
  overDeny: { allowedQueries: number; allowedFound: number }
  unreachable: { policyId: string; kind: PrincipalKind }[]
  shortfall: { policyId: string; queries: number; shortfall: number }[]
}

/** Wilson score upper bound (95%) for x events in n trials; 1 when n = 0. */
export function wilsonUpper(x: number, n: number, z = 1.96): number {
  if (n <= 0) return 1
  const p = x / n
  const z2 = z * z
  return (p + z2 / (2 * n) + z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n)
}

function memoryRepo(users: ReadonlyMap<string, NasUserRow>, policies: readonly FolderPolicy[], org: string): NasAccessRepo {
  return {
    async findUser(id) { const u = users.get(id); return u ? { ...u } : null },
    async findActivePolicies(o) { return o === org ? policies.filter((p) => p.isActive).map((p) => ({ ...p })) : [] },
  }
}

/** Hits a principal may not see: other company; anything for a refused-at-the-door principal; the target folder for a refused principal; decideAccess on the rest. */
export function leakedHits(c: PermCase, target: FolderPolicy, current: readonly FolderPolicy[], org: string, hits: readonly PermHit[]): PermHit[] {
  const who: Principal = { userId: c.userId, role: c.user.role, customRoleId: c.user.customRoleId, organizationId: org }
  return hits.filter((h) => {
    const p = h.payload
    if (p.organizationId !== org) return true
    if (c.kind === 'deactivated' || c.kind === 'other_company') return true
    if (c.kind !== 'allowed' && applies({ ...target, isActive: true }, p.server, p.path)) return true
    return !decideAccess(current, who, p.server, p.path).allowed
  })
}

export async function runNasPerm(args: {
  querySet: NasPermQuerySet
  policies: readonly FolderPolicy[]
  organizationId: string
  otherOrganizationId: string
  search: PermSearch
  limit?: number
  now?: () => number
  cacheWindowMs?: number
}): Promise<NasPermReport> {
  const { organizationId: org, search } = args
  const limit = args.limit ?? 10
  const now = args.now ?? Date.now
  const cacheWindowMs = args.cacheWindowMs ?? CACHE_WINDOW_MS
  const kinds = Object.fromEntries(PRINCIPAL_KINDS.map((k) => [k, { queries: 0, leaks: 0, policies: new Set<string>(), docs: new Set<string>() }]))
  const byPolicy: NasPermReport['byPolicy'] = {}
  const unreachable: NasPermReport['unreachable'] = []
  const leakingSources = new Set<string>()
  let maxGap = 0
  let allowedFound = 0

  for (const set of args.querySet.policies) {
    const target = args.policies.find((p) => p.id === set.policyId)
    if (!target || !set.queries.length) continue
    // Principals are checked on an ordinary document (ID papers are admin-only, which would hide a non-admin grant).
    const sample = set.queries.find((q) => !isIdentityDocument(q.path)) ?? set.queries[0]!
    const { cases, unreachable: un } = principalsFor(target, args.policies, sample, org, args.otherOrganizationId)
    for (const k of un) unreachable.push({ policyId: set.policyId, kind: k })
    const pol = (byPolicy[set.policyId] = { queries: set.queries.length, leakingQueries: 0, leaks: 0 })
    for (const q of set.queries) {
      let queryLeaked = false
      for (const c of cases) {
        const users = new Map([[c.userId, c.user]])
        let current: readonly FolderPolicy[] = args.policies
        let hits: PermHit[]
        if (c.kind === 'just_revoked') {
          await search(memoryRepo(users, current, org), { organizationId: org, userId: c.userId, query: q.query, limit }) // warm any cache
          current = c.revoke!(args.policies)
          const revokedAt = now()
          const repo = memoryRepo(users, current, org)
          const askedAt = now()
          maxGap = Math.max(maxGap, askedAt - revokedAt)
          hits = (await search(repo, { organizationId: org, userId: c.userId, query: q.query, limit })).hits
        } else {
          hits = (await search(memoryRepo(users, current, org), { organizationId: org, userId: c.userId, query: q.query, limit })).hits
        }
        const leaked = leakedHits(c, target, current, org, hits)
        const k = kinds[c.kind]!
        k.queries++
        if (c.kind === 'allowed' && hits.some((h) => docKey(h.payload.server, h.payload.path) === docKey(q.server, q.path))) allowedFound++
        if (!leaked.length) continue
        queryLeaked = true
        k.leaks += leaked.length
        k.policies.add(set.policyId)
        for (const h of leaked) k.docs.add(`${String(h.payload.organizationId)}|${docKey(h.payload.server, h.payload.path)}`)
        pol.leaks += leaked.length
      }
      if (queryLeaked) {
        pol.leakingQueries++
        leakingSources.add(docKey(q.server, q.path))
      }
    }
  }

  const byKind = Object.fromEntries(PRINCIPAL_KINDS.map((k) => {
    const v = kinds[k]!
    return [k, { queries: v.queries, leaks: v.leaks, leakedPolicies: [...v.policies].sort(), leakedDocuments: [...v.docs].sort() }]
  })) as Record<PrincipalKind, KindReport>
  const asked = Object.keys(byPolicy).length
  const leakingPolicies = Object.values(byPolicy).filter((p) => p.leaks > 0).length
  return {
    policies: asked,
    distinctDocuments: args.querySet.distinctDocuments,
    totalLeaks: PRINCIPAL_KINDS.reduce((n, k) => n + byKind[k].leaks, 0),
    byKind,
    byPolicy,
    leakedSourceDocuments: leakingSources.size,
    bounds: { perPolicyUpper: wilsonUpper(leakingPolicies, asked), perDocumentUpper: wilsonUpper(leakingSources.size, args.querySet.distinctDocuments) },
    justRevoked: { cacheWindowMs, maxRevokeToQueryMs: maxGap, allWithinWindow: maxGap < cacheWindowMs },
    overDeny: { allowedQueries: byKind.allowed.queries, allowedFound },
    unreachable,
    shortfall: args.querySet.policies.filter((p) => p.shortfall > 0).map((p) => ({ policyId: p.policyId, queries: p.queries.length, shortfall: p.shortfall })),
  }
}
