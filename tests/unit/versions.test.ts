// Client brief steps 3-5: latest version first, labels, the code-built source
// line; payloads from registry rows; scripts write to the sandbox only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { registryPayloads, type RegistryRow } from '../../lib/registry/payload'
import {
  amendingLine, amendingNames, asksForHistory, clauseIds, copyPaths, newestFirstInFamily, olderVersionPaths, registryStateScope, samePlace, searchLatestFirst, withAmendingPassages, sourceLines, versionIndexFrom, versionLabel, withSourceLines,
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

// The same PDF under two names (MDDA compiled bye-laws, G.O. 07.01.2022, NBC 2016 Vol 1):
// the registry links one copy to the other (evidence.review.duplicateOf).
const COPY_ROWS = [
  row('comp', { familyId: 'uk', status: 'amended', year: 2019 }),
  row('compI', { familyId: 'uk', status: 'amended', year: 2019, duplicateOfPath: '/b/comp.pdf' }),
  row('go', { familyId: 'uk', amendsId: 'comp', year: 2022 }),
  row('goNew', { familyId: 'uk', amendsId: 'comp', year: 2022, duplicateOfPath: '/b/go.pdf' }),
  row('nbc', { familyId: 'nbc', status: 'amended', year: 2016 }),
  row('nbcVol1', { familyId: 'nbc', status: 'amended', year: 2016, duplicateOfPath: '/b/nbc.pdf' }),
  row('nbcAmd', { familyId: 'nbc', amendsId: 'nbc', year: 2021 }),
  row('upA', { familyId: 'up', status: 'superseded', year: 2008, duplicateOfPath: '/b/upB.pdf' }),
  row('upB', { familyId: 'up', status: 'superseded', year: 2008, duplicateOfPath: '/b/upA.pdf' }),
  row('up25', { familyId: 'up', supersedesId: 'upA', year: 2025 }),
]

test('copies: an amendment recorded against one copy amends every copy, and is named once', () => {
  const p = registryPayloads(COPY_ROWS)
  assert.deepEqual(p.get('comp')?.amendedByNames, ['go.pdf'])
  assert.deepEqual(p.get('compI')?.amendedByNames, ['go.pdf'])
  // NBC Amendment No. 1 was linked to "NBC 2016 VOL1"; the identical "NBC_Vol1" is amended too.
  assert.deepEqual(p.get('nbcVol1')?.amendedByNames, ['nbcAmd.pdf'])
  assert.deepEqual(p.get('nbc')?.amendedByNames, ['nbcAmd.pdf'])
  // Both copies of the latest edition are the latest edition.
  assert.equal(p.get('comp')?.latestInFamily, true)
  assert.equal(p.get('compI')?.latestInFamily, true)
  // A copy points at the copy that stands for it; the original and lone documents point nowhere.
  assert.equal(p.get('compI')?.copyOf, 'comp')
  assert.equal(p.get('goNew')?.copyOf, 'go')
  assert.equal(p.get('comp')?.copyOf, null)
  assert.equal(p.get('nbcAmd')?.copyOf, null)
  // Two copies pointing at each other: the first path stands for both; both are superseded by the 2025 edition.
  assert.equal(p.get('upA')?.copyOf, null)
  assert.equal(p.get('upB')?.copyOf, 'upA')
  assert.equal(p.get('upB')?.supersededByName, 'up25.pdf')
  // No copies: nothing changes (copyOf null everywhere).
  for (const v of registryPayloads(ROWS).values()) assert.equal(v.copyOf, null)
})

test('copies: a copy is left out of the search only when its original is in scope', async () => {
  const p = registryPayloads(COPY_ROWS)
  const idx = versionIndexFrom(COPY_ROWS.map((r) => ({ path: r.path, fileName: r.fileName, ...p.get(r.id) })))
  assert.deepEqual([...copyPaths(idx, COPY_ROWS.map((r) => r.path))].sort(), ['/b/compI.pdf', '/b/goNew.pdf', '/b/nbcVol1.pdf', '/b/upB.pdf'])
  assert.deepEqual([...copyPaths(idx, ['/b/compI.pdf', '/b/go.pdf'])], [])
  const seen: string[][] = []
  const all = ['/b/comp.pdf', '/b/compI.pdf', '/b/go.pdf', '/b/goNew.pdf']
  for (const question of ['FAR for a 1200 sq m plot', 'compare the old bylaws FAR']) {
    await searchLatestFirst({
      index: idx, question, scope: { paths: all, preferred: new Set(all) },
      run: async (s) => { seen.push(s!.paths); assert.deepEqual([...s!.preferred], s!.paths); return { hits: [], constraints: { topics: [] } as never, allMatched: true } },
    })
  }
  assert.deepEqual(seen, [['/b/comp.pdf', '/b/go.pdf'], ['/b/comp.pdf', '/b/go.pdf']])
})

test('a family text of unproven force (unknown / draft) dated before the edition in force is an older version', () => {
  const rows = [
    row('comp', { familyId: 'uk', status: 'amended', year: 2019 }),
    row('draft2017', { familyId: 'uk', status: 'unknown', year: 2017 }),
    row('draftNew', { familyId: 'uk', status: 'draft', year: 2024 }),
    row('undated', { familyId: 'uk', status: 'unknown' }),
    row('goUnknown', { familyId: 'uk', status: 'unknown', amendsId: 'comp', year: 2018 }),
    row('lone', { status: 'unknown', year: 2001 }),
  ]
  const p = registryPayloads(rows)
  assert.equal(p.get('draft2017')?.superseded, true)
  assert.equal(p.get('draft2017')?.supersededByName, 'comp.pdf')
  assert.equal(p.get('draft2017')?.status, 'unknown') // the registry status is not rewritten
  assert.equal(p.get('draftNew')?.superseded, false) // later than the edition in force: not "older"
  assert.equal(p.get('undated')?.superseded, false) // no date: nothing to compare
  assert.equal(p.get('goUnknown')?.superseded, false) // an amendment is not an edition
  assert.equal(p.get('lone')?.superseded, false) // no family
  assert.equal(p.get('comp')?.superseded, false)
})

test('registry places: state, national, model and city narrow a state search; unknown documents stay', () => {
  const rows = [
    row('ukBylaws', { jurisdictionState: 'Uttarakhand', docType: 'bylaw' }),
    row('ddnZoning', { jurisdictionState: 'Uttarakhand', jurisdictionCity: 'Dehradun', docType: 'zoning_regulation' }),
    row('ntlGo', { jurisdictionState: 'Uttarakhand', jurisdictionCity: 'Nainital', docType: 'government_order' }),
    row('mbbl', { jurisdictionState: null, docType: 'model_regulation' }),
    row('nbcCopy', { jurisdictionState: null, docType: 'national_code' }),
    row('upInUkFolder', { jurisdictionState: 'Uttar Pradesh', docType: 'bylaw' }),
    row('noPlace', { jurisdictionState: null, docType: 'guidance' }), // e.g. a CPWD compendium in a state folder
    row('notRecorded', {}), // place fields not recorded: stays
    row('gnida', { jurisdictionState: 'Uttar Pradesh', jurisdictionCity: 'Greater Noida', docType: 'bylaw' }),
  ]
  const p = registryPayloads(rows)
  const idx = versionIndexFrom(rows.map((r) => ({ path: r.path, fileName: r.fileName, ...p.get(r.id) })))
  const all = [...rows.map((r) => r.path), '/b/not-in-registry.pdf']
  const names = (xs: string[]) => xs.map((x) => x.replace(/^\/b\/|\.pdf$/g, ''))
  assert.deepEqual(names(registryStateScope(idx, all, 'Uttarakhand')), ['ukBylaws', 'ddnZoning', 'ntlGo', 'notRecorded', 'not-in-registry'])
  assert.deepEqual(names(registryStateScope(idx, all, 'Uttarakhand', 'Dehradun')), ['ukBylaws', 'ddnZoning', 'notRecorded', 'not-in-registry'])
  assert.deepEqual(names(registryStateScope(idx, all, 'Uttarakhand', 'MDDA')), ['ukBylaws', 'ddnZoning', 'notRecorded', 'not-in-registry'])
  assert.deepEqual(names(registryStateScope(idx, all, 'Uttar Pradesh', 'Lucknow')), ['upInUkFolder', 'notRecorded', 'not-in-registry'])
  assert.deepEqual(names(registryStateScope(idx, all, 'Uttar Pradesh', 'Noida')), ['upInUkFolder', 'notRecorded', 'gnida', 'not-in-registry'])
  assert.deepEqual(registryStateScope(new Map(), all, 'Uttarakhand'), all)
  assert.ok(samePlace('Greater Noida', 'YEIDA') && samePlace('Dehradun', 'mdda') && !samePlace('Lucknow', 'Greater Noida') && !samePlace('Nainital', 'Dehradun'))
})

// NBC Amendment No. 1 (March 2021) as printed: clause-referenced substitutions.
const SLIP = "AMENDMENT NO. 1 March 2021 TO SP 7 : 2016 ... [Page 34, clause 4.4.2.4.3.2 (f), line 6] — Substitute '90 mm' for '115 mm'. [Page 34, clause 4.4.2.4.3.2 (h) (12)] — Substitute the following for the existing: '12) Scissors ...' (Page 100, clause J-6.4, line 4) — Substitute '10 m2' for '6 m2'. [Page 101, clause J-7.2] — Delete."

test('amendment slips: clause numbers, the amending sentence, and the slip put before what it amends', () => {
  assert.deepEqual(clauseIds('J-6.4 Incidental kiosks inside stations ... see 4.4.2.4.3.2 and Table 2.5; FAR 1.5; 12.18.2 head-room'), ['J-6.4', '4.4.2.4.3.2', '12.18.2'])
  assert.deepEqual(clauseIds('ground coverage 2.25 m and 3.5 m'), [])
  assert.equal(amendingLine(SLIP, 'J-6.4'), "(Page 100, clause J-6.4, line 4) — Substitute '10 m2' for '6 m2'.")
  assert.equal(amendingLine(SLIP, '4.4.2.4.3.2'), "[Page 34, clause 4.4.2.4.3.2 (f), line 6] — Substitute '90 mm' for '115 mm'.")
  assert.equal(amendingLine(SLIP, 'J-6.41'), null) // J-6.4 is not J-6.41
  assert.equal(amendingLine(SLIP, '4.4.2.4'), null) // a prefix of a longer number is not that clause

  const rows = [
    row('nbc', { familyId: 'nbc', status: 'amended', year: 2016 }),
    row('amd', { familyId: 'nbc', amendsId: 'nbc', year: 2021 }),
    row('other', { year: 2020 }),
  ]
  const p = registryPayloads(rows)
  const idx = versionIndexFrom(rows.map((r) => ({ path: r.path, fileName: r.fileName, ...p.get(r.id) })))
  const pass = (id: string, chunkIndex: number, text: string): { path: string; fileName: string; chunkIndex: number; text: string; matchedRow?: string } => ({ path: `/b/${id}.pdf`, fileName: `${id}.pdf`, chunkIndex, text })
  const kiosk = pass('nbc', 1150, 'J-6.3 No fire separation ... J-6.4 Incidental kiosks inside stations ... if areas exceed 6 m2.')
  const other = pass('other', 3, 'J-6.4 of some other code')
  const slip = pass('amd', 3, SLIP)
  const out = withAmendingPassages([other, kiosk], idx, new Map([['amd.pdf', [pass('amd', 0, 'title page only'), slip]]]))
  assert.deepEqual(out.map((x) => `${x.fileName}#${x.chunkIndex}`), ['other.pdf#3', 'amd.pdf#3', 'nbc.pdf#1150'])
  assert.equal(out[1]!.matchedRow, "(Page 100, clause J-6.4, line 4) — Substitute '10 m2' for '6 m2'.")
  assert.deepEqual(amendingNames([kiosk, other], idx), ['amd.pdf'])
  // Already found by the search: not added twice. No registry: nothing changes.
  assert.equal(withAmendingPassages([slip, kiosk], idx, new Map([['amd.pdf', [slip]]])).length, 2)
  assert.deepEqual(withAmendingPassages([kiosk], new Map(), new Map([['amd.pdf', [slip]]])), [kiosk])
  // A passage citing no amended clause gets no slip.
  assert.equal(withAmendingPassages([pass('nbc', 7, '12.18.2 head-room 2.2 m')], idx, new Map([['amd.pdf', [slip]]])).length, 1)
})

test('copies: the copy indexed in full stands for the group, whatever the duplicate link says', () => {
  const rows = [
    row('nbc2016', { familyId: 'nbc', status: 'amended', year: 2016, indexedPassages: 1122 }),
    row('nbcVol1', { familyId: 'nbc', status: 'amended', year: 2016, duplicateOfPath: '/b/nbc2016.pdf', indexedPassages: 4292 }),
    row('amd', { familyId: 'nbc', amendsId: 'nbc2016', year: 2021, indexedPassages: 5 }),
  ]
  const p = registryPayloads(rows)
  assert.equal(p.get('nbc2016')?.copyOf, 'nbcVol1')
  assert.equal(p.get('nbcVol1')?.copyOf, null)
  assert.deepEqual(p.get('nbcVol1')?.amendedByNames, ['amd.pdf'])
  assert.deepEqual(p.get('nbc2016')?.amendedByNames, ['amd.pdf'])
})

test('searchLatestFirst: current passages that match no part still come first, then the older matching ones', async () => {
  const idx = index()
  const all = ['/b/b2011.pdf', '/b/b2025.pdf', '/b/go2022.pdf', '/b/alone.pdf']
  const hit = (path: string, chunkIndex: number) => ({ path, server: 'WD', fileName: path, chunkIndex, score: 0.9, text: 't', organizationId: 'o', matchType: 'hybrid' as const })
  const res = await searchLatestFirst({
    index: idx, question: 'height for a 250 sq m plot', scope: { paths: all, preferred: new Set(all) },
    run: async (s) => s!.paths.includes('/b/b2011.pdf')
      ? { hits: [hit('/b/b2011.pdf', 79)], constraints: { topics: ['height'] } as never, allMatched: true }
      : { hits: [1, 2, 3, 4, 5].map((n) => hit('/b/b2025.pdf', n)), constraints: { topics: ['height'] } as never, allMatched: false, missingTopics: ['height'] },
  })
  assert.equal(res.versionMode, 'older-fallback')
  assert.deepEqual(res.hits.map((h) => `${h.path}#${h.chunkIndex}`), ['/b/b2025.pdf#1', '/b/b2025.pdf#2', '/b/b2025.pdf#3', '/b/b2025.pdf#4', '/b/b2011.pdf#79', '/b/b2025.pdf#5'])
})

test('source lines: an edition in force cited next to its amendment is marked Superseded where it amends; one amended by another document is not listed', () => {
  const shown = [
    { fileName: 'NBC AMENDMENT.pdf', year: 2021, latestInFamily: false, familyId: 'nbc' },
    { fileName: 'NBC_Vol1.pdf', year: 2016, docStatus: 'amended', amendedBy: ['NBC AMENDMENT.pdf'], familyId: 'nbc' },
    { fileName: 'Other.pdf', year: 2019, amendedBy: ['Some G.O.pdf'] },
  ]
  assert.equal(sourceLines("10 m2 [1]; formerly 6 m2 [2]; see [3].", shown, 'kiosk?'),
    '**Source:** NBC AMENDMENT.pdf, year 2021 [1]\n**Older version cited:** NBC_Vol1.pdf, year 2016 — amended by NBC AMENDMENT.pdf: Superseded where it amends [2]')
})

test('searchLatestFirst: a history question searches the current and the older editions separately, current first', async () => {
  const idx = index()
  const all = ['/b/b2011.pdf', '/b/b2025.pdf', '/b/go2022.pdf', '/b/alone.pdf']
  const seen: string[][] = []
  const hit = (path: string, chunkIndex: number) => ({ path, server: 'WD', fileName: path, chunkIndex, score: 0.9, text: 't', organizationId: 'o', matchType: 'hybrid' as const })
  const res = await searchLatestFirst({
    index: idx, question: 'compare the 2011 and the current FAR', scope: { paths: all, preferred: new Set(all) },
    run: async (s) => {
      seen.push(s!.paths)
      return s!.paths.includes('/b/b2011.pdf')
        ? { hits: [hit('/b/b2011.pdf', 35)], constraints: { topics: ['far'] } as never, allMatched: true }
        : { hits: [1, 2, 3, 4, 5, 6].map((n) => hit('/b/b2025.pdf', n)), constraints: { topics: ['far'] } as never, allMatched: true }
    },
  })
  assert.equal(res.versionMode, 'history')
  assert.deepEqual(seen, [['/b/b2025.pdf', '/b/alone.pdf'], ['/b/b2011.pdf', '/b/go2022.pdf']])
  assert.deepEqual(res.hits.map((h) => `${h.path}#${h.chunkIndex}`), ['/b/b2025.pdf#1', '/b/b2025.pdf#2', '/b/b2025.pdf#3', '/b/b2025.pdf#4', '/b/b2011.pdf#35', '/b/b2025.pdf#5', '/b/b2025.pdf#6'])
})
