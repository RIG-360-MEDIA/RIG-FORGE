// Client brief steps 3-5: latest version first, labels, the code-built source
// line; payloads from registry rows; scripts write to the sandbox only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { registryPayloads, type RegistryRow } from '../../lib/registry/payload'
import {
  asksForHistory, newestFirstInFamily, olderVersionPaths, searchLatestFirst, sourceLines, versionIndexFrom, versionLabel, withSourceLines,
} from '../../lib/rag/versions'
import { requireDevCollection, requireSandboxUrl } from '../../scripts/lib/sandbox-guard'
import { toSandboxSql } from '../../scripts/sandbox-apply-sql'

const row = (id: string, over: Partial<RegistryRow>): RegistryRow => ({
  id, server: 'WD', path: `/b/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', ...over,
})

const ROWS = [
  row('b2011', { familyId: 'f', status: 'superseded', effectiveFrom: '2011-04-12', dateSource: 'title_page' }),
  row('b2025', { familyId: 'f', supersedesId: 'b2011', effectiveFrom: new Date('2025-04-01T00:00:00Z') as never, dateSource: 'title_page' }),
  row('go2022', { familyId: 'f', status: 'superseded', amendsId: 'b2011', effectiveFrom: '2022-01-07', dateSource: 'file_name_estimated' }),
  row('alone', { year: 2016, dateSource: 'file_name_estimated' }),
]

test('payloads: superseded points at the family\'s latest edition; a lone document is its own latest', () => {
  const p = registryPayloads(ROWS)
  assert.equal(p.get('b2011')?.superseded, true)
  assert.equal(p.get('b2011')?.supersededByName, 'b2025.pdf')
  assert.equal(p.get('go2022')?.supersededByName, 'b2025.pdf')
  assert.equal(p.get('b2025')?.latestInFamily, true)
  assert.equal(p.get('b2025')?.effectiveFrom, '2025-04-01')
  assert.equal(p.get('alone')?.familyId, 'alone')
  assert.equal(p.get('alone')?.latestInFamily, true)
  assert.deepEqual(p.get('b2011')?.amendedByNames, []) // a superseded G.O. amends nothing any more
})

const index = () => {
  const p = registryPayloads(ROWS)
  return versionIndexFrom(ROWS.map((r) => ({ path: r.path, fileName: r.fileName, ...p.get(r.id) })))
}

test('older versions are left out only when their family\'s current edition is in scope', () => {
  const idx = index()
  assert.deepEqual([...olderVersionPaths(idx, ['/b/b2011.pdf', '/b/b2025.pdf', '/b/go2022.pdf', '/b/alone.pdf'])].sort(), ['/b/b2011.pdf', '/b/go2022.pdf'])
  assert.deepEqual([...olderVersionPaths(idx, ['/b/b2011.pdf', '/b/alone.pdf'])], [])
  assert.equal(versionIndexFrom([{ path: '/x.pdf', text: 'no registry' }]).size, 0)
})

test('history questions, English and Hindi', () => {
  for (const q of ['compare the old bylaws FAR', 'what was the previous setback', 'FAR as of 2015', 'difference between 2011 and 2025 bylaws', 'पुराने उपविधि में सेटबैक', 'पिछले नियमों से तुलना']) assert.ok(asksForHistory(q), q)
  for (const q of ['setback for 500 sq m commercial plot', 'old city area parking', 'FAR for household plots', 'latest FAR in Dehradun']) assert.ok(!asksForHistory(q), q)
})

test('family members newest first in the slots they hold; others keep their place', () => {
  const idx = index()
  const hits = [{ path: '/b/b2011.pdf' }, { path: '/x/nbc.pdf' }, { path: '/b/b2025.pdf' }, { path: '/b/alone.pdf' }]
  assert.deepEqual(newestFirstInFamily(hits, idx).map((h) => h.path), ['/b/b2025.pdf', '/x/nbc.pdf', '/b/b2011.pdf', '/b/alone.pdf'])
  assert.deepEqual(newestFirstInFamily(hits, new Map()), hits)
})

test('searchLatestFirst: no registry = one search, unchanged scope', async () => {
  const scopes: unknown[] = []
  const res = await searchLatestFirst({
    index: new Map(), question: 'q', scope: { paths: ['a'], preferred: new Set() },
    run: async (s) => { scopes.push(s); return { hits: [], constraints: { topics: [] } as never, allMatched: true } },
  })
  assert.equal(res.versionMode, 'no-registry')
  assert.deepEqual(scopes, [{ paths: ['a'], preferred: new Set() }])
})

test('searchLatestFirst: older editions only after the current ones gave nothing', async () => {
  const idx = index()
  const all = ['/b/b2011.pdf', '/b/b2025.pdf', '/b/go2022.pdf', '/b/alone.pdf']
  const seen: string[][] = []
  const hit = (path: string) => ({ path, server: 'WD', fileName: path, chunkIndex: 1, score: 0.9, text: 't', organizationId: 'o', matchType: 'hybrid' as const })
  const res = await searchLatestFirst({
    index: idx, question: 'setback', scope: { paths: all, preferred: new Set(all) },
    run: async (s) => {
      seen.push(s!.paths)
      const old = s!.paths.includes('/b/b2011.pdf')
      return { hits: old ? [hit('/b/b2011.pdf')] : [], constraints: { topics: ['setback'] } as never, allMatched: old }
    },
  })
  assert.deepEqual(seen, [['/b/b2025.pdf', '/b/alone.pdf'], ['/b/b2011.pdf', '/b/go2022.pdf']])
  assert.equal(res.versionMode, 'older-fallback')
  assert.equal(res.hits[0]?.path, '/b/b2011.pdf')
})

test('labels and the source line', () => {
  assert.equal(versionLabel({ docDate: '2025-04-01', dateSource: 'title_page', latestInFamily: true, familyId: 'f' }), ' (dated 01 Apr 2025) [latest version in the library]')
  assert.equal(versionLabel({ year: 2023 }), ' (year 2023)')
  assert.equal(versionLabel({ year: 2023, dateSource: 'estimated' }), ' (year 2023, estimated)')
  assert.match(versionLabel({ year: 2016, dateSource: 'folder_estimated' }), /year 2016, estimated from the folder name/)
  const shown = [
    { fileName: 'B2025.pdf', docDate: '2025-04-01', dateSource: 'title_page', latestInFamily: true, familyId: 'f' },
    { fileName: 'B2011.pdf', docDate: '2011-04-12', dateSource: 'title_page', superseded: true, supersededBy: 'B2025.pdf', familyId: 'f' },
    { fileName: 'misc.pdf' },
  ]
  assert.equal(sourceLines('FAR 1.5 [1]; earlier 1.2 [2].', shown, 'FAR?'),
    '**Source:** B2025.pdf, dated 01 Apr 2025 — latest version in the library [1]\n**Older version cited:** B2011.pdf, dated 12 Apr 2011 — Superseded by B2025.pdf [2]')
  assert.equal(sourceLines('nothing cited', shown, 'q').split('\n')[0], '**Source:** B2025.pdf, dated 01 Apr 2025 — latest version in the library')
  assert.equal(sourceLines('x [3]', shown, 'q'), '**Source:** misc.pdf, date not known [3]')
  // Applied twice, one source line.
  const once = withSourceLines('FAR 1.5 [1].', shown, 'q')
  assert.equal(withSourceLines(once, shown, 'q'), once)
})

test('sandbox guard: dev_perm URLs and dev_ collections only', () => {
  assert.throws(() => requireSandboxUrl('postgresql://u:p@h:5432/db?schema=public'), /not the sandbox/)
  assert.throws(() => requireSandboxUrl('postgresql://u:p@h:5432/db'), /not the sandbox/)
  assert.equal(requireSandboxUrl('postgresql://u:p@h:5432/db?schema=dev_perm&pgbouncer=true'), 'postgresql://u:p@h:5432/db?schema=dev_perm&pgbouncer=true')
  assert.throws(() => requireDevCollection('trijya_bylaws_e5', false), /live collection/)
  assert.equal(requireDevCollection('dev_trijya_bylaws_e5', false), 'dev_trijya_bylaws_e5')
  const sql = toSandboxSql('ALTER TABLE public."X" ADD c INT;\nCREATE FUNCTION public.f() LANGUAGE plpgsql SET search_path = public AS $$ BEGIN END $$;')
  assert.ok(!/\bpublic\b/.test(sql) && sql.includes('dev_perm."X"') && sql.includes('search_path = dev_perm'))
  assert.throws(() => toSandboxSql('GRANT SELECT ON dev_perm."X" TO public;'), /public schema/)
})
