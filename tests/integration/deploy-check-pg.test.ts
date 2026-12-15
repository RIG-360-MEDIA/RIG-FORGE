// Red-team RT-P0A-03 and -15: deploy-check's real DB read, run as the read-only role the
// deploy workflow uses, against the CI Postgres after prisma/manual is applied. Skips
// unless DATABASE_URL points at a local database: it creates roles and test rows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
// @ts-expect-error plain ESM script without types
import { readDeployState, SENTINEL_ID } from '../../scripts/ops/deploy-read.mjs'
// @ts-expect-error plain ESM script without types
import { decideDeploy } from '../../scripts/ops/deploy-decision.mjs'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const asUser = (user: string, pass: string) => { const u = new URL(url); u.username = user; u.password = pass; return u.toString() }

test('RT-P0A-03: the deploy-check role sees the lock, the runs and the sentinel; a lock refuses the deploy', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const owner = new PrismaClient({ datasourceUrl: url })
  const id = `it-lock-${Date.now()}`
  try {
    await owner.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'it_deploy_check') THEN CREATE ROLE it_deploy_check LOGIN PASSWORD 'it' IN ROLE forge_deploy_check; END IF; END $$`)
    const ro = new PrismaClient({ datasourceUrl: asUser('it_deploy_check', 'it') })
    try {
      let s = await readDeployState(ro)
      assert.equal(s.lockTable.present, true)
      assert.equal(s.lockTable.sentinelVisible, true, 'the read-only role must see the sentinel row')
      assert.equal(decideDeploy({ now: Date.now(), runs: s.runs, locks: s.locks, lockTable: { ...s.lockTable, required: true } }).ok, true)

      await owner.$executeRawUnsafe(`INSERT INTO public."ForgeBuildLock" (id, kind, holder) VALUES ($1, 'it build', 'ci')`, id)
      s = await readDeployState(ro)
      assert.ok(s.locks.some((l: { id: string }) => l.id === id), 'the held lock is visible to the read-only role')
      assert.ok(!s.locks.some((l: { id: string }) => l.id === SENTINEL_ID), 'the sentinel is never a lock')
      const d = decideDeploy({ now: Date.now(), runs: s.runs, locks: s.locks, lockTable: { ...s.lockTable, required: true } })
      assert.equal(d.ok, false); assert.equal(d.code, 1)

      await assert.rejects(ro.$executeRawUnsafe(`INSERT INTO public."ForgeBuildLock" (id, kind, holder) VALUES ('x', 'x', 'x')`), 'the role is read-only')
    } finally {
      await ro.$disconnect()
    }
  } finally {
    await owner.$executeRawUnsafe(`DELETE FROM public."ForgeBuildLock" WHERE id = $1`, id)
    await owner.$disconnect()
  }
})

test('RT-P0A-03: a role without the policy sees zero rows, and the check fails closed', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const owner = new PrismaClient({ datasourceUrl: url })
  try {
    await owner.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'it_no_policy') THEN CREATE ROLE it_no_policy LOGIN PASSWORD 'it'; END IF; END $$`)
    await owner.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO it_no_policy`)
    await owner.$executeRawUnsafe(`GRANT SELECT ON public."ForgeBuildLock", public."BylawsReindexRun", public."NasReindexRun" TO it_no_policy`)
    const np = new PrismaClient({ datasourceUrl: asUser('it_no_policy', 'it') })
    try {
      const s = await readDeployState(np)
      assert.equal(s.lockTable.sentinelVisible, false)
      const d = decideDeploy({ now: Date.now(), runs: s.runs, locks: s.locks, lockTable: { ...s.lockTable, required: true } })
      assert.equal(d.ok, false); assert.equal(d.code, 2)
    } finally {
      await np.$disconnect()
    }
  } finally {
    await owner.$disconnect()
  }
})
