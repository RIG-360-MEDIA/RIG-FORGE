// The sandbox SQL runner must never be able to reach production (public).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

process.env.APPLY_SANDBOX_SQL_IMPORT_ONLY = '1'

test('URL check: only schema=dev_perm passes', async () => {
  const { sandboxSchemaOf } = await import('../../scripts/ops/apply-sandbox-sql.mjs')
  assert.equal(sandboxSchemaOf('postgresql://u:p@h:5432/db?schema=dev_perm'), 'dev_perm')
  assert.equal(sandboxSchemaOf('postgresql://u:p@h:5432/db?schema=public'), 'public')
  assert.equal(sandboxSchemaOf('postgresql://u:p@h:5432/db'), null)
  assert.equal(sandboxSchemaOf('not a url'), null)
})

test('rewrite: public. and search_path = public both move to dev_perm', async () => {
  const { toSandbox } = await import('../../scripts/ops/apply-sandbox-sql.mjs')
  const out = toSandbox(`CREATE TABLE public."X" ();\nCREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN END $$;\n-- public comment kept\nSELECT 'public."X"'::regclass;`)
  assert.match(out, /dev_perm\."X"/)
  assert.match(out, /search_path = dev_perm/)
  assert.doesNotMatch(out.split('\n').filter((l) => !l.startsWith('--')).join('\n'), /\bpublic\b/)
})

test('rewrite refuses SQL that still names public after the rewrite', async () => {
  const { toSandbox } = await import('../../scripts/ops/apply-sandbox-sql.mjs')
  assert.throws(() => toSandbox('SET search_path TO public;'), /refusing/)
  assert.throws(() => toSandbox('GRANT USAGE ON SCHEMA public TO anon;'), /refusing/)
})

test('every new manual SQL file rewrites cleanly', async () => {
  const { toSandbox } = await import('../../scripts/ops/apply-sandbox-sql.mjs')
  const dir = join('prisma', 'manual')
  for (const f of readdirSync(dir).filter((n) => n >= '2026-12-09' && n.endsWith('.sql'))) {
    assert.doesNotThrow(() => toSandbox(readFileSync(join(dir, f), 'utf8')), f)
  }
})
