// G-S7.05 R-06 (4) / judge: every SQL undo script (prisma/manual/revert/*.sql,
// prisma/manual/down/*.sql) must run TWICE on a scratch Postgres and leave a
// schema from which the forward files restore the original schema exactly.
// Checker: scripts/ops/check-revert-sql.mjs. These fixtures prove it catches the
// failure classes. CI migrations job (local Postgres service) only: it creates
// and drops its own scratch databases.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const CHECKER = path.join('scripts', 'ops', 'check-revert-sql.mjs')

const FORWARD = `CREATE TABLE IF NOT EXISTS public."Fx" (id int PRIMARY KEY, a int);
CREATE INDEX IF NOT EXISTS "Fx_a_idx" ON public."Fx" (a);
`
function fixture(revert: string, folder: 'revert' | 'down' = 'revert'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revert-fx-'))
  fs.writeFileSync(path.join(dir, 'ORDER.txt'), '# fixture\n2026-01-01-fx.sql\n')
  fs.writeFileSync(path.join(dir, '2026-01-01-fx.sql'), FORWARD)
  fs.mkdirSync(path.join(dir, folder))
  fs.writeFileSync(path.join(dir, folder, folder === 'down' ? '2026-01-01-fx.down.sql' : '2026-01-01-fx.revert.sql'), revert)
  return dir
}

async function withScratchDb(fn: (dbUrl: string) => void): Promise<void> {
  const admin = new PrismaClient({ datasourceUrl: url })
  const name = `revert_fx_${process.pid}_${Date.now()}`
  await admin.$executeRawUnsafe(`CREATE DATABASE ${name}`)
  try {
    const u = new URL(url)
    u.pathname = `/${name}`
    u.search = ''
    fn(u.toString())
  } finally {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    await admin.$disconnect()
  }
}

function run(dir: string, dbUrl: string) {
  return spawnSync(process.execPath, [CHECKER, '--url-env', 'FX_URL', '--dir', dir], {
    env: { ...process.env, FX_URL: dbUrl }, encoding: 'utf8',
  })
}

const opts = { skip: !local && 'no local DATABASE_URL' }

test('checker exists', opts, () => {
  assert.ok(fs.existsSync(CHECKER), `${CHECKER} is missing`)
})

test('a correct, re-runnable revert passes (with BEGIN/COMMIT wrapper)', opts, async () => {
  const dir = fixture('BEGIN;\nDROP INDEX IF EXISTS public."Fx_a_idx";\nDROP TABLE IF EXISTS public."Fx";\nCOMMIT;\n')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /2026-01-01-fx\.revert\.sql: run 1 ok, run 2 ok, forward again ok, schema restored/)
  })
})

test('a down/ script is checked the same way', opts, async () => {
  const dir = fixture('DROP TABLE IF EXISTS public."Fx";\n', 'down')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /2026-01-01-fx\.down\.sql: run 1 ok, run 2 ok/)
  })
})

test('a revert that fails on its second run is caught', opts, async () => {
  const dir = fixture('DROP TABLE public."Fx";\n')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout + r.stderr, /run 2 FAILED/)
  })
})

test('a revert that changes nothing is caught', opts, async () => {
  const dir = fixture('SELECT 1;\n')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout + r.stderr, /changed nothing/)
  })
})

test('a revert after which the forward files cannot restore the schema is caught', opts, async () => {
  const dir = fixture('ALTER TABLE IF EXISTS public."Fx" ADD COLUMN IF NOT EXISTS junk int;\n')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout + r.stderr, /schema NOT restored/)
  })
})

test('a data undo (forward marked "!") must leave the schema unchanged, and passes when it does', opts, async () => {
  const dir = fixture('DROP TABLE IF EXISTS public."Fx";\n')
  fs.writeFileSync(path.join(dir, 'ORDER.txt'), '# fixture\n2026-01-01-base.sql\n!2026-01-01-fx.sql\n')
  fs.writeFileSync(path.join(dir, '2026-01-01-base.sql'), FORWARD)
  fs.writeFileSync(path.join(dir, '2026-01-01-fx.sql'), 'UPDATE public."Fx" SET a = 1 WHERE a IS NULL;\n')
  await withScratchDb((db) => {
    const r = spawnSync(process.execPath, [CHECKER, '--url-env', 'FX_URL', '--dir', dir, '--include-data-changes'], { env: { ...process.env, FX_URL: db }, encoding: 'utf8' })
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout, /data undo .* changed the schema/)
  })
  fs.writeFileSync(path.join(dir, 'revert', '2026-01-01-fx.revert.sql'), 'UPDATE public."Fx" SET a = NULL WHERE a = 1;\n')
  await withScratchDb((db) => {
    const r = spawnSync(process.execPath, [CHECKER, '--url-env', 'FX_URL', '--dir', dir, '--include-data-changes'], { env: { ...process.env, FX_URL: db }, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /data undo: schema unchanged throughout/)
  })
})

test('the connection string is never printed', opts, async () => {
  const dir = fixture('DROP TABLE IF EXISTS public."Fx";\n')
  await withScratchDb((db) => {
    const r = run(dir, db)
    assert.ok(!(r.stdout + r.stderr).includes('postgres:postgres@'), 'connection string printed')
  })
})
