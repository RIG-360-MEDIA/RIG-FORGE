// Step 3 item 6: version-aware scope (lib/rag/applicability.ts). Only evidenced facts act.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  applicabilityEnabled, compileApplicability, demoteHits, planApplicability, scopeWithApplicability,
  type ApplicabilityData,
} from '../../lib/rag/applicability'

const P = (s: string) => `/utility data/bye laws/${s}`
const doc = (path: string, role = 'canonical') => ({ path, role })
const ex = (id: string, status_grade: string, documents: unknown[]) => ({ expression_id: id, status_grade, documents })
const entry = (o: Record<string, unknown>) => ({
  work_id: 'w', principal_expression_id: null, amendment_expression_ids: [], drafts_to_ignore: [],
  superseded_do_not_use: [], unknown_status_expression_ids: [], ...o,
})
const authority = (authority_id: string, authority_name: string, type: string, entries: unknown[]) =>
  ({ authority_id, authority_name, type, entries })

const exprs = {
  expressions: [
    ex('hr-main', 'fact', [doc(P('8 haryana/main.pdf')), doc(P('8 haryana/copy of main.pdf'), 'copy_byte_identical')]),
    ex('hr-draft', 'fact', [doc(P('8 haryana/draft.pdf'))]),
    ex('hr-draft-claim', 'claim', [doc(P('8 haryana/draft-claim.pdf'))]),
    ex('hr-old', 'fact', [doc(P('8 haryana/old.pdf'))]),
    ex('hr-old-claim', 'claim', [doc(P('8 haryana/old-claim.pdf'))]),
    ex('hr-unknown', 'claim', [doc(P('8 haryana/unknown.pdf'))]),
    ex('hr-amend', 'fact', [doc(P('misc/hr-amendment.pdf'))]),
    ex('up-main', 'fact', [doc(P('26 up/main.pdf'))]),
    ex('up-old', 'fact', [doc(P('26 up/old.pdf'))]),
    ex('up-orphan-old', 'fact', [doc(P('26 up/orphan-old.pdf'))]),
  ],
}
const appl = {
  authorities: [
    authority('IN-HR', 'Haryana', 'state', [entry({
      principal_expression_id: 'hr-main', amendment_expression_ids: ['hr-amend'],
      drafts_to_ignore: ['hr-draft', 'hr-draft-claim'], superseded_do_not_use: ['hr-old', 'hr-old-claim'],
      unknown_status_expression_ids: ['hr-unknown'],
    })]),
    authority('IN-UP', 'Uttar Pradesh', 'state', [
      entry({ principal_expression_id: 'up-main', superseded_do_not_use: ['up-old'] }),
      entry({ work_id: 'orphan', principal_expression_id: null, superseded_do_not_use: ['up-orphan-old'] }),
    ]),
  ],
}
const data: ApplicabilityData = compileApplicability(appl, exprs)

const hrPaths = [
  'main.pdf', 'copy of main.pdf', 'draft.pdf', 'draft-claim.pdf', 'old.pdf', 'old-claim.pdf', 'unknown.pdf', 'other.pdf',
].map((f) => P(`8 haryana/${f}`))
const hrScope = () => ({ paths: [...hrPaths], preferred: new Set(hrPaths) })
const ALL = [...hrPaths, P('misc/hr-amendment.pdf'), P('26 up/main.pdf'), P('26 up/old.pdf'), P('26 up/orphan-old.pdf')]

test('flag off: scope returned untouched (same object), even with data', () => {
  delete process.env.RAG_APPLICABILITY
  assert.equal(applicabilityEnabled(), false)
  const s = hrScope()
  assert.equal(scopeWithApplicability(s, { state: 'Haryana', allPaths: ALL }, data), s)
})

test('flag on with no data file: scope untouched (never breaks search)', () => {
  const s = hrScope()
  assert.equal(scopeWithApplicability(s, { state: 'Haryana', allPaths: ALL }, null, true), s)
})

test('superseded (fact) is excluded when the principal is in scope', () => {
  const plan = planApplicability(data, hrScope(), { state: 'Haryana', allPaths: ALL })
  assert.ok(plan.exclude.has(P('8 haryana/old.pdf')))
})

test('draft (fact) is excluded; draft (claim) is only demoted', () => {
  const plan = planApplicability(data, hrScope(), { state: 'Haryana', allPaths: ALL })
  assert.ok(plan.exclude.has(P('8 haryana/draft.pdf')))
  assert.ok(!plan.exclude.has(P('8 haryana/draft-claim.pdf')))
  assert.ok(plan.demote.has(P('8 haryana/draft-claim.pdf')))
  assert.ok(!plan.exclude.has(P('8 haryana/old-claim.pdf')))
  assert.ok(plan.demote.has(P('8 haryana/old-claim.pdf')))
})

test('unknown status is never excluded or demoted; unlisted documents untouched', () => {
  const plan = planApplicability(data, hrScope(), { state: 'Haryana', allPaths: ALL })
  for (const f of ['unknown.pdf', 'other.pdf', 'main.pdf']) {
    assert.ok(!plan.exclude.has(P(`8 haryana/${f}`)), f)
    assert.ok(!plan.demote.has(P(`8 haryana/${f}`)), f)
  }
})

test('same-content copy is excluded when its original is in scope, kept when not', () => {
  const plan = planApplicability(data, hrScope(), { state: 'Haryana', allPaths: ALL })
  assert.ok(plan.exclude.has(P('8 haryana/copy of main.pdf')))
  const noOrig = { paths: hrPaths.filter((p) => !p.endsWith('/main.pdf')), preferred: new Set<string>() }
  assert.ok(!planApplicability(data, noOrig, { state: 'Haryana', allPaths: ALL }).exclude.has(P('8 haryana/copy of main.pdf')))
})

test('a superseded edition is kept when the work has no principal (never empties a work)', () => {
  const s = { paths: [P('26 up/old.pdf'), P('26 up/orphan-old.pdf'), P('26 up/main.pdf')], preferred: new Set<string>() }
  const plan = planApplicability(data, s, { state: 'Uttar Pradesh', allPaths: ALL })
  assert.ok(plan.exclude.has(P('26 up/old.pdf')))
  assert.ok(!plan.exclude.has(P('26 up/orphan-old.pdf')))
  const noPrincipal = { paths: [P('26 up/old.pdf')], preferred: new Set<string>() }
  assert.ok(!planApplicability(data, noPrincipal, { state: 'Uttar Pradesh', allPaths: ALL }).exclude.has(P('26 up/old.pdf')))
})

test('amendment of the principal is pulled into scope (and preferred) when the folder scope missed it', () => {
  const out = scopeWithApplicability(hrScope(), { state: 'Haryana', allPaths: ALL }, data, true)
  assert.ok(out.paths.includes(P('misc/hr-amendment.pdf')))
  assert.ok(out.preferred.has(P('misc/hr-amendment.pdf')))
  assert.equal(out.paths.filter((p) => p === P('misc/hr-amendment.pdf')).length, 1)
})

test('amendment is not pulled in when the principal is not in scope', () => {
  const s = { paths: [P('8 haryana/other.pdf')], preferred: new Set<string>() }
  assert.ok(!scopeWithApplicability(s, { state: 'Haryana', allPaths: ALL }, data, true).paths.includes(P('misc/hr-amendment.pdf')))
})

test('scope result: excluded paths gone from paths and preferred; pool otherwise not widened', () => {
  const out = scopeWithApplicability(hrScope(), { state: 'Haryana', allPaths: ALL }, data, true)
  assert.ok(!out.paths.includes(P('8 haryana/old.pdf')) && !out.preferred.has(P('8 haryana/old.pdf')))
  assert.ok(!out.paths.includes(P('8 haryana/draft.pdf')))
  assert.ok(out.paths.includes(P('8 haryana/unknown.pdf')))
  const before = new Set(hrScope().paths)
  const added = out.paths.filter((p) => !before.has(p))
  assert.deepEqual(added, [P('misc/hr-amendment.pdf')]) // only the named amendment
  assert.ok(!out.preferred.has(P('8 haryana/draft-claim.pdf'))) // demoted: loses the state boost
})

test("a state's rules are never filtered by another state's relations", () => {
  // Uttar Pradesh scope: Haryana's superseded/draft facts must not act, and vice versa.
  const upScope = { paths: [P('26 up/main.pdf'), P('8 haryana/old.pdf'), P('8 haryana/draft.pdf')], preferred: new Set<string>() }
  const plan = planApplicability(data, upScope, { state: 'Uttar Pradesh', allPaths: ALL })
  assert.ok(!plan.exclude.has(P('8 haryana/old.pdf')))
  assert.ok(!plan.exclude.has(P('8 haryana/draft.pdf')))
  const hr = planApplicability(data, { paths: [P('26 up/main.pdf'), P('26 up/old.pdf')], preferred: new Set() }, { state: 'Haryana', allPaths: ALL })
  assert.equal(hr.exclude.size, 0)
  assert.equal(hr.include.size, 0)
})

test('central area: state relations do not act', () => {
  const s = { paths: [P('8 haryana/old.pdf'), P('8 haryana/main.pdf')], preferred: new Set<string>() }
  assert.equal(planApplicability(data, s, { area: 'central', allPaths: ALL }).exclude.size, 0)
})

test('all-states area: every state acts on its own documents', () => {
  const s = { paths: ALL.slice(), preferred: new Set<string>() }
  const plan = planApplicability(data, s, { area: 'all-states', allPaths: ALL })
  assert.ok(plan.exclude.has(P('8 haryana/old.pdf')) && plan.exclude.has(P('26 up/old.pdf')))
})

test('a path that is both a principal in one expression and superseded in another is never excluded', () => {
  const e2 = { expressions: [...exprs.expressions, ex('dup', 'fact', [doc(P('8 haryana/main.pdf'))])] }
  const a2 = { authorities: [authority('IN-HR', 'Haryana', 'state', [entry({ principal_expression_id: 'hr-main', superseded_do_not_use: ['dup'] })])] }
  const d2 = compileApplicability(a2, e2)
  assert.ok(!planApplicability(d2, hrScope(), { state: 'Haryana', allPaths: ALL }).exclude.has(P('8 haryana/main.pdf')))
})

test('path matching ignores case and surrounding spaces', () => {
  const s = { paths: [P('8 HARYANA/Main.pdf'), P('8 haryana/OLD.PDF ')], preferred: new Set<string>() }
  assert.ok(planApplicability(data, s, { state: 'haryana', allPaths: ALL }).exclude.has(P('8 haryana/OLD.PDF ')))
})

test('demoteHits: demoted documents go behind the others, order otherwise kept; no demotion = same array', () => {
  const hits = ['a', 'old-claim', 'b', 'old-claim2', 'c'].map((p) => ({ path: p }))
  const demote = new Map([['old-claim', 1], ['old-claim2', 1]])
  assert.deepEqual(demoteHits(hits, demote).map((h) => h.path), ['a', 'b', 'c', 'old-claim', 'old-claim2'])
  assert.equal(demoteHits(hits, new Map()), hits)
})

test('unknown state or no state/area: scope untouched', () => {
  const s = hrScope()
  assert.equal(scopeWithApplicability(s, { state: 'Atlantis', allPaths: ALL }, data, true), s)
  assert.equal(scopeWithApplicability(s, { allPaths: ALL }, data, true), s)
})

test('a question about history or an old edition keeps superseded editions in; drafts and copies still go', () => {
  const plan = planApplicability(data, hrScope(), { state: 'Haryana', history: true, allPaths: ALL })
  assert.ok(!plan.exclude.has(P('8 haryana/old.pdf')))
  assert.ok(!plan.demote.has(P('8 haryana/old-claim.pdf')))
  assert.ok(plan.exclude.has(P('8 haryana/draft.pdf')))
  assert.ok(plan.exclude.has(P('8 haryana/copy of main.pdf')))
})
