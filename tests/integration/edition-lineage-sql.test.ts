// T4 lineage links (owner decision 16 Dec 2026, "ok to everything" / "Hide them"):
// prisma/manual/2026-12-16-rag-edition-lineage.sql marks 9 reviewed older editions superseded
// by their successor (7 pairs) and its undo restores them. Runs in the CI migrations job
// against the scratch Postgres (skips without a local DATABASE_URL); fixture rows carry the
// production ids and file names, and are removed at the end.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

import { registryPayloads, type RegistryRow } from '../../lib/registry/payload'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const FORWARD = path.join('prisma', 'manual', '2026-12-16-rag-edition-lineage.sql')
const REVERT = path.join('prisma', 'manual', 'revert', '2026-12-16-rag-edition-lineage.revert.sql')
const BY = 't4-lineage-20261216'

/** The statement splitter of scripts/ops/apply-manual-sql.mjs. */
function statements(sql: string): string[] {
  const out: string[] = []
  let cur = ''
  let inDollar = false
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.replace(/^\s*--.*$/, '')
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inDollar = !inDollar
    cur += line + '\n'
    if (!inDollar && /;\s*$/.test(line)) {
      if (cur.trim()) out.push(cur.trim().replace(/;$/, ''))
      cur = ''
    }
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

interface Fx { id: string; fileName: string; status: string; familyId: string | null; supersedesId?: string | null; year: number | null; effectiveFrom: string | null; dateSource: string | null; docType?: string }
// Values as in the production registry export of 15 Dec 2026 (S1.02 inputs).
const FIXTURES: Fx[] = [
  { id: 'cmxeodkm50080pg0zmj30hfvh', fileName: 'Uniform_byelaws_DCR.pdf', status: 'notified', familyId: null, year: 2018, effectiveFrom: '2018-02-27', dateSource: 'title_page' },
  { id: 'cmxeo7853001ipg0z1vxuam0t', fileName: 'UDCPR Updated 30.01.22 (1).pdf', status: 'notified', familyId: 'fam-mh-udcpr-2020', supersedesId: 'cmxeorlpr000ybg3w69a1ze7s', year: 2022, effectiveFrom: '2022-01-30', dateSource: 'title_page' },
  { id: 'cmxeo96hl003ipg0znbvu49ae', fileName: 'Building_Bye_Laws.pdf', status: 'unknown', familyId: null, year: 1984, effectiveFrom: null, dateSource: 'title_page' },
  { id: 'cmxep2p27000pqx4hjfrekb1w', fileName: '2012-06-01-258-English.pdf', status: 'notified', familyId: 'fam-mp-bvr-2012', year: 2012, effectiveFrom: '2012-06-01', dateSource: 'gazette_ref' },
  { id: 'cmxeodmj50082pg0zcaknb0l6', fileName: 'Model Rajasthan Building By Law-2013.pdf', status: 'unknown', familyId: null, year: 2013, effectiveFrom: '2013-02-18', dateSource: 'title_page' },
  { id: 'cmxeogs9c00bapg0zkk4nm7l5', fileName: 'unified building bye laws 2017.pdf', status: 'notified', familyId: null, year: 2017, effectiveFrom: '2017-10-24', dateSource: 'gazette_ref' },
  { id: 'cmxeo8f6b002qpg0z595wquy2', fileName: '23-II-2.(G.O).pdf', status: 'notified', familyId: null, year: 2010, effectiveFrom: '2010-06-16', dateSource: 'gazette_ref' },
  { id: 'cmxeoanbf0050pg0zcjoeks8q', fileName: 'TNCDRBR-2019 building bye laws.pdf', status: 'notified', familyId: null, year: 2019, effectiveFrom: '2019-02-04', dateSource: 'title_page' },
  { id: 'cmxeoeegi008upg0zs0sdwlhq', fileName: 'Affordable Housing-EWS & LIG.pdf', status: 'notified', familyId: 'fam-up-ews-lig-bylaw-2009', year: 2010, effectiveFrom: '2010-01-14', dateSource: 'title_page' },
  { id: 'cmxeou8tl003sbg3w68r2rcb9', fileName: 'Affordable Housing-EWS & LIG.pdf', status: 'notified', familyId: 'fam-up-ews-lig-bylaw-2009', year: 2010, effectiveFrom: '2010-01-14', dateSource: 'title_page' },
  { id: 'cmxep2p260001qx4hmngup1u0', fileName: 'uttarpradesh bylaws.pdf', status: 'notified', familyId: 'fam-up-bbl-2008', supersedesId: 'cmxeoayve005cpg0z6imq611f', year: 2025, effectiveFrom: '2025-07-03', dateSource: 'manual' },
  { id: 'cmxeor70v000ibg3wusf372ns', fileName: 'tbp Building Byelaws-2006.pdf', status: 'notified', familyId: null, year: 2008, effectiveFrom: '2008-07-25', dateSource: 'title_page' },
  { id: 'cmxeo83fj002epg0z56qdhfdw', fileName: 'GUWAHATI-BUILDING-CONSTRUCTION-BYELAWS-2014.pdf', status: 'unknown', familyId: null, year: null, effectiveFrom: null, dateSource: null },
  { id: 'cmxep2p29001iqx4hd1w03ab8', fileName: 'SHAMAN_BYE_LAWS.pdf', status: 'unknown', familyId: 'fam-mdda-compounding-bylaw', year: null, effectiveFrom: null, dateSource: null },
  { id: 'cmxeocvbz007apg0z5duzidbc', fileName: 'CompoundingBye-Laws.pdf', status: 'unknown', familyId: 'fam-mdda-compounding-bylaw', year: null, effectiveFrom: null, dateSource: null },
  { id: 'cmxeosw9k002cbg3wbaop78rc', fileName: 'COMPOUNDING  awas vikas.pdf', status: 'notified', familyId: 'fam-uk-compounding-amendment-2003', year: 2003, effectiveFrom: null, dateSource: 'title_page', docType: 'amendment' },
  // A rejected pair stays as it is (AP rules 2012 in the Telangana folder: still in force there).
  { id: 'cmxeo7rp20022pg0z1vxuam0t-decoy', fileName: 'G.O.Ms_.No_.168Dt.07-4-2012-AP-Building-Rules.pdf', status: 'amended', familyId: 'fam-ap-building-rules-2012', year: 2012, effectiveFrom: '2012-04-07', dateSource: 'title_page' },
]
const OLDER = ['cmxeodkm50080pg0zmj30hfvh', 'cmxeo96hl003ipg0znbvu49ae', 'cmxeodmj50082pg0zcaknb0l6', 'cmxeo8f6b002qpg0z595wquy2', 'cmxeoeegi008upg0zs0sdwlhq',
  'cmxeou8tl003sbg3w68r2rcb9', 'cmxeor70v000ibg3wusf372ns', 'cmxep2p29001iqx4hd1w03ab8', 'cmxeocvbz007apg0z5duzidbc']

const FIELDS = '"id", "fileName", "status", "familyId", "supersedesId", "year", to_char("effectiveFrom", \'YYYY-MM-DD\') AS "effectiveFrom", "dateSource", "amendsId", "path", "server", "reviewStatus", "docType"'
type Row = { id: string; fileName: string; status: string; familyId: string | null; supersedesId: string | null; year: number | null; effectiveFrom: string | null; dateSource: string | null; amendsId: string | null; path: string; server: string; reviewStatus: string; docType: string }

async function apply(db: PrismaClient, file: string): Promise<void> {
  const stmts = statements(fs.readFileSync(file, 'utf8'))
  await db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s) })
}
async function rows(db: PrismaClient): Promise<Map<string, Row>> {
  const ids = FIXTURES.map((f) => f.id)
  const r = await db.$queryRawUnsafe<Row[]>(`SELECT ${FIELDS} FROM "RagDocument" WHERE "id" = ANY($1::text[])`, ids)
  return new Map(r.map((x) => [x.id, x]))
}

test('the forward file deletes nothing and is marked as a data change in ORDER.txt', () => {
  const sql = fs.readFileSync(FORWARD, 'utf8').replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /\bDELETE\b|\bTRUNCATE\b|\bDROP\s+(?!TABLE IF EXISTS t4_edition_link)/i)
  const order = fs.readFileSync(path.join('prisma', 'manual', 'ORDER.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim())
  assert.ok(order.includes('!2026-12-16-rag-edition-lineage.sql'))
})

test('lineage links: 9 older editions superseded into their successor\'s family; twice = once; undo restores', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const db = new PrismaClient({ datasourceUrl: url })
  const ids = FIXTURES.map((f) => f.id)
  try {
    await db.$executeRawUnsafe(`DELETE FROM "RagDocumentHistory" WHERE "changedBy" = $1`, BY)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocument" WHERE "id" = ANY($1::text[])`, ids)
    for (const f of FIXTURES) {
      await db.$executeRawUnsafe(
        `INSERT INTO "RagDocument" ("id", "collection", "server", "path", "fileName", "status", "familyId", "supersedesId", "year", "effectiveFrom", "dateSource", "reviewStatus", "reviewNote", "docType")
         VALUES ($1, 'bylaws', 'WD', $2, $3, $4, $5, $6, $7, $8::date, $9, 'approved', 'T4 fixture (an approved unknown status needs a note)', $10)`,
        f.id, `/t4-fixture/${f.id}/${f.fileName}`, f.fileName, f.status, f.familyId, f.supersedesId ?? null, f.year, f.effectiveFrom, f.dateSource, f.docType ?? 'bylaw')
    }
    const before = await rows(db)
    const count = async () => (await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagDocument"`))[0]!.n
    const n0 = await count()

    await apply(db, FORWARD)
    const once = await rows(db)
    const hist1 = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagDocumentHistory" WHERE "changedBy" = $1`, BY)
    await apply(db, FORWARD)
    const twice = await rows(db)
    const hist2 = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagDocumentHistory" WHERE "changedBy" = $1`, BY)
    assert.deepEqual([...twice.values()], [...once.values()], 'second run changes nothing')
    assert.equal(hist2[0]!.n, hist1[0]!.n)
    assert.equal(await count(), n0, 'no row deleted or added')

    for (const id of OLDER) assert.equal(once.get(id)!.status, 'superseded', id)
    const fam = (id: string) => once.get(id)!.familyId
    assert.equal(fam('cmxeodkm50080pg0zmj30hfvh'), 'fam-mh-udcpr-2020')
    assert.equal(fam('cmxeo96hl003ipg0znbvu49ae'), 'fam-mp-bvr-2012')
    assert.equal(fam('cmxeogs9c00bapg0zkk4nm7l5'), 'fam-rj-building-regulations')
    assert.equal(fam('cmxeodmj50082pg0zcaknb0l6'), 'fam-rj-building-regulations')
    assert.equal(fam('cmxeoanbf0050pg0zcjoeks8q'), 'fam-tn-building-rules')
    assert.equal(fam('cmxeo8f6b002qpg0z595wquy2'), 'fam-tn-building-rules')
    assert.equal(fam('cmxeoeegi008upg0zs0sdwlhq'), 'fam-up-bbl-2008')
    assert.equal(fam('cmxeou8tl003sbg3w68r2rcb9'), 'fam-up-bbl-2008')
    assert.equal(fam('cmxeo83fj002epg0z56qdhfdw'), 'fam-guwahati-building-bylaws')
    assert.equal(fam('cmxeor70v000ibg3wusf372ns'), 'fam-guwahati-building-bylaws')
    assert.equal(fam('cmxep2p29001iqx4hd1w03ab8'), 'fam-uk-compounding-amendment-2003')
    assert.equal(fam('cmxeocvbz007apg0z5duzidbc'), 'fam-uk-compounding-amendment-2003')
    // Existing successor links are kept; empty ones filled.
    assert.equal(once.get('cmxeo7853001ipg0z1vxuam0t')!.supersedesId, 'cmxeorlpr000ybg3w69a1ze7s')
    assert.equal(once.get('cmxep2p260001qx4hmngup1u0')!.supersedesId, 'cmxeoayve005cpg0z6imq611f')
    assert.equal(once.get('cmxeogs9c00bapg0zkk4nm7l5')!.supersedesId, 'cmxeodmj50082pg0zcaknb0l6')
    // The undated 2014 Guwahati bye-laws get the year of their name (estimate, with its source).
    assert.equal(once.get('cmxeo83fj002epg0z56qdhfdw')!.year, 2014)
    assert.equal(once.get('cmxeo83fj002epg0z56qdhfdw')!.dateSource, 'file_name_estimated')
    // The rejected pair is untouched.
    assert.deepEqual(once.get('cmxeo7rp20022pg0z1vxuam0t-decoy'), before.get('cmxeo7rp20022pg0z1vxuam0t-decoy'))

    // What search will see after the payload sync: superseded, named successor, successor latest.
    const reg: RegistryRow[] = [...once.values()].map((r) => ({
      id: r.id, server: r.server, path: r.path, fileName: r.fileName, status: r.status, familyId: r.familyId, supersedesId: r.supersedesId,
      amendsId: r.amendsId, effectiveFrom: r.effectiveFrom, year: r.year, dateSource: r.dateSource, reviewStatus: r.reviewStatus, docType: r.docType,
    }))
    const p = registryPayloads(reg)
    assert.equal(p.get('cmxeodmj50082pg0zcaknb0l6')!.superseded, true)
    assert.equal(p.get('cmxeodmj50082pg0zcaknb0l6')!.supersededByName, 'unified building bye laws 2017.pdf')
    assert.equal(p.get('cmxeogs9c00bapg0zkk4nm7l5')!.latestInFamily, true)
    assert.equal(p.get('cmxeor70v000ibg3wusf372ns')!.supersededByName, 'GUWAHATI-BUILDING-CONSTRUCTION-BYELAWS-2014.pdf')
    assert.equal(p.get('cmxeo8f6b002qpg0z595wquy2')!.supersededByName, 'TNCDRBR-2019 building bye laws.pdf')

    // Undo, twice: every fixture back to its values before.
    await apply(db, REVERT)
    await apply(db, REVERT)
    assert.deepEqual([...(await rows(db)).values()].sort((a, b) => a.id.localeCompare(b.id)), [...before.values()].sort((a, b) => a.id.localeCompare(b.id)))
    assert.equal(await count(), n0)
  } finally {
    await db.$executeRawUnsafe(`DELETE FROM "RagDocumentHistory" WHERE "changedBy" = $1`, BY)
    await db.$executeRawUnsafe(`DELETE FROM "RagDocument" WHERE "id" = ANY($1::text[])`, ids)
    await db.$disconnect()
  }
})
