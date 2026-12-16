/**
 * Version-aware scope (Step 3 item 6; flag RAG_APPLICABILITY=1, default off).
 *
 * The Step 3 data says, per authority, which expression of each work is the
 * principal edition in force, which later documents amend it, and which
 * documents are superseded, drafts or same-content copies. This module turns
 * that into three things for one search scope:
 *   - paths to leave out (superseded editions, drafts, non-head copies),
 *   - amendments to search together with the principal (added to the scope,
 *     not to the candidate pool: the pool size does not change),
 *   - demotions (documents the data only CLAIMS are superseded or drafts).
 *
 * Only evidenced facts act. A 'fact' leaves a document out; a 'claim' only
 * demotes it (loses the state boost, goes behind the others in the result);
 * unknown status never acts. It only narrows or names: a pool is never
 * widened with other documents (a flag test showed that lowers recall), and
 * a state's rules are only ever judged by that state's own authority.
 * Pure: no network, no index. Data from RAG_APPLICABILITY_DIR (a folder with
 * the Step 3 applicability.json and expressions.json) until the DB tables
 * exist. Without the flag or the data, search is exactly as before.
 */
import fs from 'node:fs'
import path from 'node:path'

import type { SearchScope } from './qdrant'

type Role = 'principal' | 'amendment' | 'draft' | 'superseded' | 'unknown' | 'copy'
type Grade = 'fact' | 'claim'

interface DocRecord {
  authorityId: string
  role: Role
  grade: Grade
  /** Normalised paths that must be in scope for this record to act (the principal, or a copy's original). */
  guard: string[]
}

export interface ApplicabilityData {
  authorities: Array<{ id: string; name: string; type: string }>
  /** By normalised path. */
  docs: Map<string, DocRecord[]>
}

export interface ApplicabilityPlan {
  /** Scope paths (as given) to leave out. */
  exclude: Set<string>
  /** Paths (as listed in the index) to add to the scope: amendments of a principal that is in scope. */
  include: Set<string>
  /** Scope paths whose documents are only claimed superseded or draft. */
  demote: Map<string, number>
}

export interface ApplicabilityContext {
  state?: string
  area?: 'central' | 'all-states'
  /** The question asks for history, a comparison or an old edition: superseded editions stay in (as in lib/rag/versions.ts). */
  history?: boolean
  /** Every document of the collection (for pulling in amendments). */
  allPaths?: string[]
}

const norm = (p: string): string => p.trim().toLowerCase()
const EMPTY: ApplicabilityPlan = { exclude: new Set(), include: new Set(), demote: new Map() }

export const applicabilityEnabled = (): boolean => process.env.RAG_APPLICABILITY === '1'

interface RawExpr { expression_id: string; status_grade?: string; documents?: Array<{ path?: string; role?: string }> }
interface RawEntry {
  principal_expression_id?: string | null
  amendment_expression_ids?: string[]
  drafts_to_ignore?: string[]
  superseded_do_not_use?: string[]
  unknown_status_expression_ids?: string[]
}
interface RawAuthority { authority_id: string; authority_name: string; type: string; entries?: RawEntry[] }

/** Build the lookup from the Step 3 applicability table and expression list. */
export function compileApplicability(
  applicability: { authorities: RawAuthority[] },
  expressions: { expressions: RawExpr[] },
): ApplicabilityData {
  const byId = new Map(expressions.expressions.map((e) => [e.expression_id, e]))
  const docs = new Map<string, DocRecord[]>()
  const add = (p: string, rec: DocRecord) => { const k = norm(p); docs.set(k, [...(docs.get(k) ?? []), rec]) }
  const paths = (e: RawExpr | undefined, copies: boolean): string[] =>
    (e?.documents ?? []).filter((d) => d.path && (d.role === 'copy_byte_identical') === copies).map((d) => norm(d.path!))
  const grade = (e: RawExpr | undefined): Grade => (e?.status_grade === 'fact' ? 'fact' : 'claim')

  for (const a of applicability.authorities) {
    for (const en of a.entries ?? []) {
      const guard = en.principal_expression_id ? paths(byId.get(en.principal_expression_id), false) : []
      const put = (ids: string[] | undefined, role: Role, needsGuard: boolean) => {
        for (const id of ids ?? []) {
          const e = byId.get(id)
          const g = grade(e)
          for (const p of paths(e, false)) add(p, { authorityId: a.authority_id, role, grade: g, guard: needsGuard ? guard : [] })
          // A byte-identical copy follows its edition: out with a superseded or draft one; out as a duplicate of a live one.
          const own = paths(e, false)
          const live = role === 'principal' || role === 'amendment'
          for (const p of paths(e, true)) {
            add(p, live || role === 'unknown'
              ? { authorityId: a.authority_id, role: role === 'unknown' ? 'unknown' : 'copy', grade: 'fact', guard: own }
              : { authorityId: a.authority_id, role, grade: g, guard: needsGuard ? guard : [] })
          }
        }
      }
      put(en.principal_expression_id ? [en.principal_expression_id] : [], 'principal', false)
      put(en.amendment_expression_ids, 'amendment', true)
      put(en.drafts_to_ignore, 'draft', false)
      put(en.superseded_do_not_use, 'superseded', true)
      put(en.unknown_status_expression_ids, 'unknown', false)
    }
  }
  return { authorities: applicability.authorities.map((a) => ({ id: a.authority_id, name: a.authority_name, type: a.type })), docs }
}

let cache: { dir: string; data: ApplicabilityData | null } | null = null

/** The Step 3 data from RAG_APPLICABILITY_DIR (applicability.json + expressions.json); null when absent or unreadable. */
export function loadApplicability(): ApplicabilityData | null {
  const dir = process.env.RAG_APPLICABILITY_DIR
  if (!dir) return null
  if (cache?.dir === dir) return cache.data
  let data: ApplicabilityData | null = null
  try {
    const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as never
    data = compileApplicability(read('applicability.json'), read('expressions.json'))
  } catch (e) {
    console.warn('[rag] applicability data not read; searching without it:', (e as Error).message)
  }
  cache = { dir, data }
  return data
}

/** Which authorities' relations may act on this search: a state's own (and its sub-authorities), the central ones, or all states'. */
function authorityPool(data: ApplicabilityData, ctx: ApplicabilityContext): ((id: string) => boolean) | null {
  if (ctx.state) {
    const node = data.authorities.find((a) => (a.type === 'state' || a.type === 'ut') && norm(a.name) === norm(ctx.state!))
    if (!node) return null
    return (id) => id === node.id || id.startsWith(`${node.id}:`)
  }
  if (ctx.area === 'central') return (id) => id === 'IN' || id.startsWith('IN:')
  if (ctx.area === 'all-states') return (id) => id.startsWith('IN-')
  return null
}

/** What the data says about one scope: leave out, pull in, demote. */
export function planApplicability(data: ApplicabilityData, scope: SearchScope, ctx: ApplicabilityContext): ApplicabilityPlan {
  const inPool = authorityPool(data, ctx)
  if (!inPool) return EMPTY
  const inScope = new Set(scope.paths.map(norm))
  const exclude = new Set<string>(), demote = new Map<string, number>(), include = new Set<string>()
  const live = (r: DocRecord) => inPool(r.authorityId)
  // A superseded edition or a copy acts only with its principal / original in scope; a draft needs nothing.
  const guarded = (r: DocRecord) => (r.role === 'draft' && r.guard.length === 0) || r.guard.some((g) => inScope.has(g))
  for (const p of scope.paths) {
    const recs = (data.docs.get(norm(p)) ?? []).filter(live)
    if (!recs.length || recs.some((r) => r.role === 'principal' || r.role === 'amendment' || r.role === 'unknown')) continue
    for (const r of recs) {
      if (!guarded(r)) continue
      if (r.role === 'copy') exclude.add(p)
      else if (r.role === 'draft' || (r.role === 'superseded' && !ctx.history)) {
        if (r.grade === 'fact') exclude.add(p)
        else demote.set(p, 1)
      }
    }
    if (exclude.has(p)) demote.delete(p)
  }
  // Never leave a search with nothing to search.
  if (exclude.size >= scope.paths.length) return EMPTY
  if (ctx.allPaths) {
    const missing = new Map<string, string[]>()
    for (const p of ctx.allPaths) { const k = norm(p); if (!inScope.has(k)) missing.set(k, [...(missing.get(k) ?? []), p]) }
    for (const [k, recs] of data.docs) {
      const named = missing.get(k)
      if (named && recs.some((r) => live(r) && r.role === 'amendment' && r.guard.some((g) => inScope.has(g)))) named.forEach((p) => include.add(p))
    }
  }
  return { exclude, include, demote }
}

/** The scope with the plan applied, and the demotions for the hits. */
export function applyApplicability(
  scope: SearchScope, ctx: ApplicabilityContext, data: ApplicabilityData | null = loadApplicability(), enabled = applicabilityEnabled(),
): { scope: SearchScope; demote: Map<string, number>; plan: ApplicabilityPlan } {
  if (!enabled || !data) return { scope, demote: EMPTY.demote, plan: EMPTY }
  const plan = planApplicability(data, scope, ctx)
  if (!plan.exclude.size && !plan.include.size && !plan.demote.size) return { scope, demote: EMPTY.demote, plan }
  const keep = (p: string) => !plan.exclude.has(p)
  const state = scope.preferred.size > 0
  const paths = [...scope.paths.filter(keep), ...plan.include]
  const preferred = new Set([...scope.preferred].filter((p) => keep(p) && !plan.demote.has(p)))
  if (state) plan.include.forEach((p) => preferred.add(p))
  return { scope: { paths, preferred }, demote: plan.demote, plan }
}

/** The scope with the plan applied (same object when nothing changes). */
export function scopeWithApplicability(
  scope: SearchScope, ctx: ApplicabilityContext, data?: ApplicabilityData | null, enabled?: boolean,
): SearchScope {
  return applyApplicability(scope, ctx, data === undefined ? loadApplicability() : data, enabled).scope
}

/** Hits of documents only claimed superseded or draft go behind the others; otherwise the order is kept. */
export function demoteHits<T extends { path: string }>(hits: T[], demote: Map<string, number>): T[] {
  if (!demote.size || !hits.some((h) => demote.has(h.path))) return hits
  return [...hits.filter((h) => !demote.has(h.path)), ...hits.filter((h) => demote.has(h.path))]
}
