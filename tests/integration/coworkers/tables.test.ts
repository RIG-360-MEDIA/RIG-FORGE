// No table may be forgotten when things are over their time, when a person leaves or when a firm leaves. A new table in the
// SQL files fails here until somebody wrote down in lib/coworkers/tables.ts what happens to it.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'

import { NO_FIRM, presentTables, TABLES, type Present } from '../../../lib/coworkers/tables'
import { adminWorld, asha, unknownTables, type AdminWorld } from './admin-world'
import { skip } from './harness'

const DIR = 'lib/coworkers/sql'
/** Every table the SQL files make, with its columns' names. */
function inFiles(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const m of text.replace(/--.*/g, '').matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+"?(\w+)"?\s*\(([^]*?)\n\);/gi)) out.set(m[1]!, [...m[2]!.matchAll(/^\s*"(\w+)"/gm)].map((c) => c[1]!))
  return out
}
const files = readdirSync(path.resolve(DIR)).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(path.resolve(DIR, f), 'utf8'))

test('every table in the SQL files stands in the list', () => {
  const made = inFiles(files.join('\n'))
  // Counted another way too, so a table written in a new style is not simply not seen.
  const said = files.join('\n').replace(/--.*/g, '').match(/CREATE\s+(?:UNLOGGED\s+)?TABLE/gi)!.length
  assert.equal(made.size, said)
  assert.ok(made.size >= 50)
  assert.deepEqual(unknownTables([...made.keys()]), [], 'write in lib/coworkers/tables.ts what happens to this table')
  for (const [name, columns] of made) assert.equal(columns.includes('organizationId'), !(name in NO_FIRM), `${name}: with a firm it belongs in TABLES, without in NO_FIRM`)
})

test('a file that looks whether a rule is there already looks at its own table', () => {
  // The test copy and the real tables stand in one database: a name alone finds the other one, and the rule is never made.
  const looks = files.join('\n').match(/FROM pg_constraint WHERE [^\n]*/g) ?? []
  assert.ok(looks.length >= 4)
  assert.deepEqual(looks.filter((l) => !/conrelid = '"Coworker\w+"'::regclass/.test(l)), [])
})

test('this test would notice a new table', () => {
  const made = inFiles('CREATE TABLE IF NOT EXISTS "CoworkerBrandNew" (\n  "id" text NOT NULL,\n  "organizationId" text NOT NULL\n);\nCREATE TABLE other (\n  "x" int\n);')
  assert.deepEqual(unknownTables([...made.keys()]), ['CoworkerBrandNew', 'other'])
})

describe('the list says what the database really does', { skip }, () => {
  let w: AdminWorld
  let real: ReadonlyMap<string, Present>
  before(async () => { w = await adminWorld(); real = await w.db.tx(presentTables) })
  after(async () => { await w?.close() })

  test('the real database has no table that is not in the list', () => {
    assert.deepEqual(unknownTables([...real.keys()]), [])
    for (const [name, r] of Object.entries(TABLES)) assert.ok(real.has(name) || r.later, `${name} is in the list but not here`)
  })

  test('every table is locked like Forge\'s own, and no other table is touched', async () => {
    const all = await w.q<{ t: string; locked: boolean }>(`SELECT c.relname::text AS t, c.relrowsecurity AS locked FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r'`)
    assert.deepEqual(all.filter((x) => x.t.startsWith('Coworker') && !x.locked).map((x) => x.t), [], 'the last file, 0900-locked.sql, must stay the last')
    assert.deepEqual(all.filter((x) => !x.t.startsWith('Coworker') && x.locked).map((x) => x.t), [])
    assert.ok(all.filter((x) => x.locked).length >= 50)
  })

  test('a table with a person or a talk in it says what happens to them', async () => {
    const people = ['userId', 'byUserId', 'createdBy', 'offBy', 'actorId', 'approvedBy', 'seniorUserId', 'toUserId', 'changedBy']
    const cascades = new Set((await w.q<{ t: string }>(`SELECT DISTINCT c.conrelid::regclass::text AS t FROM pg_constraint c WHERE c.contype = 'f' AND c.confdeltype = 'c' AND c.confrelid = '"CoworkerJob"'::regclass`)).map((r) => r.t.replaceAll('"', '')))
    for (const [name, { columns }] of real) {
      const r = TABLES[name]
      if (!r) continue
      if (people.some((c) => columns.has(c))) assert.notEqual(r.person, 'none', `${name} knows a person`)
      if (r.person === 'gone' || r.person === 'mine') assert.ok(columns.has('userId'), `${name}: whose is it`)
      if (r.person === 'mine') assert.ok(columns.has('scope'), name)
      if (name === 'CoworkerJob') continue
      if (columns.has('jobId')) assert.notEqual(r.talk, 'none', `${name} knows a talk`)
      assert.equal(r.talk === 'with', cascades.has(name), `${name}: does the database take it along with the talk`)
      if (r.talk === 'gone' || r.steps) assert.ok(columns.has('jobId'), name)
    }
  })

  test('no key, code or secret is ever written into the files of a firm', () => {
    for (const [name, { columns }] of real) {
      const r = TABLES[name]
      if (!r || r.files !== 'rows') continue
      for (const h of r.hides ?? []) assert.ok(columns.has(h), `${name} has no ${h}`)
      const open = [...columns].filter((c) => !(r.hides ?? []).includes(c))
      assert.deepEqual(open.filter((c) => /secret|keyRef|token$|refresh|access$|verifier|challenge|publicKey|bytes|password/i.test(c)), [], name)
    }
  })

  test('the test world itself fills every table, so the other tests look at all of them', async () => {
    await w.fill(asha, 'WORD')
    for (const [name, n] of Object.entries(await w.counts('firm-a'))) if (name !== 'CoworkerRecordStart') assert.ok(n > 0, `${name} is empty in the tests`)
  })
})
