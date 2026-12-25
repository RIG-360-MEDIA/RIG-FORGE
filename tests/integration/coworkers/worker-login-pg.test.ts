// The worker's own login opens the coworkers' tables and a little of Forge, only for the firms named, and nothing else.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { PrismaClient } from '@prisma/client'

import { FORGE_RIGHTS, loginSteps, SHUT } from '../../../lib/coworkers/worker-login'
import { asRole, freshDatabase, loginFor, skip, type TestDb } from './harness'

test('odd names never get into the text of a step', () => {
  const p = { role: 'r', schema: 'public', firms: ['a'], columns: [] }
  for (const bad of [{ ...p, role: 'r"; DROP' }, { ...p, schema: "p'" }, { ...p, firms: [] }, { ...p, secret: "x' SUPERUSER" }]) assert.throws(() => loginSteps(bad))
  assert.throws(() => loginSteps({ ...p, firms: ["a' OR true"], columns: [{ table: 'Task', column: 'id' }] }))
})

// Not while every test signs in as the worker: this one needs the owner beside it.
describe('the login', { skip: skip || !!process.env.COWORKERS_TEST_LOGIN }, () => {
  let t: TestDb
  let w: PrismaClient
  let role = ''
  const said = async (sql: string): Promise<string> => w.$queryRawUnsafe(sql).then((r) => JSON.stringify(r), (e: unknown) => (/permission denied|row-level security/.test(String(e)) ? 'shut' : String(e)))
  before(async () => {
    t = await freshDatabase({ withForge: true })
    role = `cwrole_${randomBytes(5).toString('hex')}`
    const password = randomBytes(12).toString('hex')
    for (const f of ['a', 'b']) {
      await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,$1,$1,now())`, `firm-${f}`)
      await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","tempPassword","role","updatedAt") VALUES ($1,$2,$1,$1,'hash-x','temp-x','ADMIN',now())`, `u-${f}`, `firm-${f}`)
      await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,$1,'ACTIVE','MEDIUM',$3,now())`, `p-${f}`, `firm-${f}`, `u-${f}`)
    }
    // Twice: it is run again after new tables.
    for (let i = 0; i < 2; i++) await loginFor(t.prisma, role, ['firm-a'], password)
    w = new PrismaClient({ datasourceUrl: asRole(t.url, role, password) })
  })
  after(async () => {
    await w?.$disconnect()
    if (role) { await t.q(`DROP OWNED BY "${role}"`); await t.q(`DROP ROLE "${role}"`) }
    await t?.close()
  })

  test('it sees its own firm and not the other', async () => {
    assert.equal(await said(`SELECT "id" FROM "User"`), '[{"id":"u-a"}]')
    assert.equal(await said(`SELECT "id" FROM "Project"`), '[{"id":"p-a"}]')
    assert.equal(await said(`SELECT "id" FROM "Organization"`), '[{"id":"firm-a"}]')
  })

  test('it cannot write for, or move a row to, the other firm', async () => {
    const add = (org: string): string => `INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p-${org}-2','${org}','n','ACTIVE','MEDIUM','u-a',now()) RETURNING "id"`
    assert.equal(await said(add('firm-b')), 'shut')
    assert.equal(await said(`UPDATE "Project" SET "organizationId" = 'firm-b' WHERE "id" = 'p-a' RETURNING "id"`), 'shut')
    assert.equal(await said(`UPDATE "Project" SET "name" = 'x' WHERE "id" = 'p-b' RETURNING "id"`), '[]')
    assert.equal(await said(add('firm-a')), '[{"id":"p-firm-a-2"}]')
  })

  test('no password can be read, and no person changed', async () => {
    for (const c of SHUT.User!) assert.equal(await said(`SELECT "${c}" FROM "User"`), 'shut', c)
    assert.equal(await said(`SELECT * FROM "User"`), 'shut')
    assert.equal(await said(`UPDATE "User" SET "role" = 'SUPER_ADMIN' WHERE "id" = 'u-a' RETURNING "id"`), 'shut')
  })

  test('of the proposal settings only the number and the words change, never whose they are', async () => {
    await t.q(`INSERT INTO "ProposalSettings" ("id","organizationId","data","updatedById","updatedAt") VALUES ('s','firm-a','{}','u-a',now())`)
    assert.equal(await said(`UPDATE "ProposalSettings" SET "data" = '{"n":1}', "updatedAt" = now() WHERE "id" = 's' RETURNING "id"`), '[{"id":"s"}]')
    for (const c of ['organizationId', 'updatedById']) assert.equal(await said(`UPDATE "ProposalSettings" SET "${c}" = 'firm-b' WHERE "id" = 's' RETURNING "id"`), 'shut', c)
  })

  test('every other table of Forge is shut', async () => {
    const all = await t.q<{ t: string }>(`SELECT relname::text AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname NOT LIKE 'Coworker%'`)
    const others = all.map((x) => x.t).filter((x) => !(x in FORGE_RIGHTS))
    assert.ok(others.length > 15)
    for (const x of others) assert.equal(await said(`SELECT 1 FROM "${x}" LIMIT 1`), 'shut', x)
    // This one is made by a file in prisma/manual, so it is not in a database made from the schema alone.
    for (const x of Object.keys(FORGE_RIGHTS).filter((y) => y !== 'RagIndexVersion')) assert.ok(all.some((y) => y.t === x), `${x} is no table of Forge any more`)
  })

  test('it cannot make, empty or delete a table, or give itself more', async () => {
    for (const sql of ['CREATE TABLE x (i int)', 'TRUNCATE "CoworkerRecord"', 'DROP TABLE "CoworkerJob"', `ALTER ROLE "${role}" SUPERUSER`, 'ALTER TABLE "User" DISABLE ROW LEVEL SECURITY', 'DROP POLICY "coworkers worker" ON "User"']) {
      const r = await said(sql)
      assert.ok(r === 'shut' || /must be owner|permission denied|Only roles with/.test(r), `${sql}: ${r.slice(0, 200)}`)
    }
  })

  test('the coworkers\' own tables are open', async () => {
    assert.equal(await said(`SELECT count(*)::int AS n FROM "CoworkerJob"`), '[{"n":0}]')
  })
})
