// Every SQL undo script must be safe to run and to re-run (G-S7.05 R-06 (4)).
//
//   node scripts/ops/check-revert-sql.mjs --url-env DATABASE_URL [--dir prisma/manual]
//        [--include-data-changes]
//
// Run on a SCRATCH database (local hosts only). It first applies every forward file
// of <dir>/ORDER.txt once (they are re-runnable; CI proves that), then for each
// <dir>/revert/*.sql and <dir>/down/*.sql, in name order:
//   0. schema fingerprint S0 (columns, constraints, indexes, functions, triggers,
//      enum types of schema public);
//   1. run the undo script (one transaction) -> must succeed and change the schema;
//   2. run it AGAIN -> must succeed and leave the same schema (re-runnable);
//   3. re-apply every forward file in ORDER.txt order -> must succeed and give S0
//      back exactly (the undo leaves nothing the forward files cannot rebuild).
// DATA undo scripts: an undo named <base>.revert.sql / <base>.down.sql whose forward file
// <base>.sql is marked "!" (changes data) in ORDER.txt must leave the SCHEMA unchanged
// (steps 1-2 then require S1 == S2 == S0 instead of a change). On the empty scratch
// database this proves syntax and re-runnability only, not the data result.
// Not proven: that an undo removes EVERYTHING its forward file added (a partial
// undo that the forward files rebuild cleanly passes); rows (scratch DB is empty).
// Files marked "!" in ORDER.txt are re-applied only with --include-data-changes.
// Prints file names and results only, never the connection string. Exit 1 on any failure.
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const argv = process.argv.slice(2)
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const flag = (n) => argv.includes(`--${n}`)

const urlEnv = opt('url-env', 'DATABASE_URL')
const url = process.env[urlEnv]
if (!url) { console.error(`check-revert-sql: ${urlEnv} is not set`); process.exit(2) }
const host = (() => { try { return new URL(url).hostname } catch { return '' } })()
if (!['localhost', '127.0.0.1', '::1', 'postgres'].includes(host)) {
  console.error('check-revert-sql: refuses a non-local database (scratch only)')
  process.exit(2)
}
const dir = opt('dir', path.join('prisma', 'manual'))
const order = fs.readFileSync(path.join(dir, 'ORDER.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
const dataFiles = new Set(order.filter((l) => l.startsWith('!')).map((l) => l.slice(1)))
const forward = order.filter((l) => !l.startsWith('!') || flag('include-data-changes')).map((l) => l.replace(/^!/, ''))
const undo = ['revert', 'down'].flatMap((sub) => {
  const d = path.join(dir, sub)
  return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.sql')).sort().map((f) => path.join(sub, f)) : []
})

// Same splitter as apply-manual-sql.mjs; top-level BEGIN/COMMIT are dropped because
// each file already runs in one transaction here.
function statements(sql) {
  const out = []
  let cur = ''
  let inDollar = false
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.replace(/^\s*--.*$/, '')
    if (((line.match(/\$\$/g) ?? []).length) % 2 === 1) inDollar = !inDollar
    cur += line + '\n'
    if (!inDollar && /;\s*$/.test(line)) {
      if (cur.trim()) out.push(cur.trim().replace(/;$/, ''))
      cur = ''
    }
  }
  if (cur.trim()) out.push(cur.trim())
  return out.filter((s) => !/^(BEGIN|START TRANSACTION|COMMIT|END)\s*$/i.test(s))
}

const FINGERPRINT = `
select coalesce(string_agg(x, E'\\n' order by x), '') as fp from (
  select 'col ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') as x
    from information_schema.columns where table_schema = 'public'
  union all select 'con ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid)
    from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'idx ' || pg_get_indexdef(i.indexrelid)
    from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace
  union all select 'fn ' || p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'trg ' || tgrelid::regclass::text || ' ' || tgname
    from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
  union all select 'type ' || typname || ' ' || coalesce((select string_agg(enumlabel, ',' order by enumsortorder) from pg_enum e where e.enumtypid = t.oid), '')
    from pg_type t where typnamespace = 'public'::regnamespace and typtype = 'e'
) s`

const db = new PrismaClient({ datasourceUrl: url })
const fingerprint = async () => (await db.$queryRawUnsafe(FINGERPRINT))[0].fp
async function runFile(rel) {
  const stmts = statements(fs.readFileSync(path.join(dir, rel), 'utf8'))
  await db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s) }, { timeout: 120_000 })
}
const firstLine = (e) => (e instanceof Error ? e.message.split('\n').filter(Boolean).slice(-1)[0] : String(e)).slice(0, 200)

let failed = 0
try {
  if (!undo.length) console.log('check-revert-sql: no undo scripts in revert/ or down/ (nothing to check)')
  else { for (const f of forward) await runFile(f); console.log(`check-revert-sql: ${forward.length} forward file(s) applied first`) }
  for (const rel of undo) {
    const s0 = await fingerprint()
    try { await runFile(rel) } catch (e) { console.log(`${path.basename(rel)}: run 1 FAILED: ${firstLine(e)}`); failed++; continue }
    const s1 = await fingerprint()
    const base = path.basename(rel).replace(/\.(revert|down)\.sql$/, '.sql')
    const dataUndo = dataFiles.has(base)
    if (dataUndo && s1 !== s0) { console.log(`${path.basename(rel)}: data undo (forward ${base} is "!") but run 1 changed the schema`); failed++; continue }
    if (!dataUndo && s1 === s0) { console.log(`${path.basename(rel)}: run 1 ok but it changed nothing in schema public`); failed++; continue }
    try { await runFile(rel) } catch (e) { console.log(`${path.basename(rel)}: run 1 ok, run 2 FAILED: ${firstLine(e)}`); failed++; continue }
    const s2 = await fingerprint()
    if (s2 !== s1) { console.log(`${path.basename(rel)}: run 1 ok, run 2 changed the schema again (not re-runnable)`); failed++; continue }
    try { for (const f of forward) await runFile(f) } catch (e) { console.log(`${path.basename(rel)}: run 1 ok, run 2 ok, forward again FAILED: ${firstLine(e)}`); failed++; continue }
    const s3 = await fingerprint()
    if (s3 !== s0) {
      const a = new Set(s0.split('\n')), b = new Set(s3.split('\n'))
      const missing = [...a].filter((x) => !b.has(x)).slice(0, 3), extra = [...b].filter((x) => !a.has(x)).slice(0, 3)
      console.log(`${path.basename(rel)}: run 1 ok, run 2 ok, forward again ok, schema NOT restored (missing: ${missing.join(' | ')}; extra: ${extra.join(' | ')})`)
      failed++
      continue
    }
    console.log(`${path.basename(rel)}: run 1 ok, run 2 ok, forward again ok, schema restored${dataUndo ? ' (data undo: schema unchanged throughout)' : ''}`)
  }
} catch (e) {
  console.error('check-revert-sql: FAILED:', firstLine(e))
  failed++
} finally {
  await db.$disconnect()
}
console.log(`check-revert-sql: ${undo.length} undo script(s), ${failed} failed`)
process.exitCode = failed ? 1 : 0
