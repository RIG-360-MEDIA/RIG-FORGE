// Adds the coworkers' own tables (lib/coworkers/sql) to a Forge database: all files in one go, all or nothing. Safe to run again.
//   node scripts/coworkers/apply-tables.mjs --env .env.local --to dev_perm            the test copy
//   node scripts/coworkers/apply-tables.mjs --env .env --to public --confirm-production  the live one
// --look: only says what is there now. It never prints an address or a password.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { PrismaClient } from '@prisma/client'

const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? '' : (args[i + 1] ?? '') }
const has = (name) => args.includes(`--${name}`)
const stop = (why) => { console.error(`apply-tables: ${why}`); process.exit(2) }

const to = opt('to')
if (!['dev_perm', 'public'].includes(to)) stop('say --to dev_perm or --to public')
if (!opt('env')) stop('say which settings file with --env')
if (to === 'public' && !has('look') && !has('confirm-production')) stop('the live database needs --confirm-production')

const env = Object.fromEntries(readFileSync(path.resolve(opt('env')), 'utf8').split(/\r?\n/).map((l) => /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]))
if (!env.DIRECT_URL) stop('no DIRECT_URL in that file')
const url = new URL(env.DIRECT_URL)
if ((url.searchParams.get('schema') ?? 'public') !== to) stop(`that file does not point at ${to}`)

const folder = 'lib/coworkers/sql'
const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()
if (files.at(-1) !== '0900-locked.sql') stop('0900-locked.sql must be the last file')
// Waits at most five seconds for a table that is in use, so nobody in Forge waits longer than that because of this.
const sql = [`SET LOCAL lock_timeout = '5s';`, ...files.map((f) => `-- ${f}\n${readFileSync(path.join(folder, f), 'utf8')}`)].join('\n')
if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(sql)) stop('a file ends the one go early')

const db = new PrismaClient({ datasourceUrl: url.toString() })
/** Ours, and a sum over the columns of everything else in both copies: that must stay as it was. */
const look = async () => (await db.$queryRawUnsafe(`
  SELECT current_schema()::text AS "in",
    count(DISTINCT c.oid) FILTER (WHERE n.nspname = current_schema() AND c.relname LIKE 'Coworker%')::int AS "ours",
    count(DISTINCT c.oid) FILTER (WHERE n.nspname = current_schema() AND c.relname LIKE 'Coworker%' AND NOT c.relrowsecurity)::int AS "notLocked",
    md5(string_agg(CASE WHEN n.nspname = current_schema() AND c.relname LIKE 'Coworker%' THEN '' ELSE n.nspname || c.relname || a.attname || a.atttypid || a.attnotnull || c.relrowsecurity END, ',' ORDER BY n.nspname, c.relname, a.attnum)
      FILTER (WHERE NOT (n.nspname = current_schema() AND c.relname LIKE 'Coworker%'))) AS "others"
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relkind = 'r' AND n.nspname IN ('public', 'dev_perm')`))[0]
try {
  const before = await look()
  if (before.in !== to) stop(`signed in to ${before.in}, not ${to}`)
  console.log(`before: ${before.ours} coworkers tables, ${before.notLocked} not locked`)
  if (!has('look')) {
    const r = spawnSync(process.execPath, [path.resolve('node_modules/prisma/build/index.js'), 'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], { encoding: 'utf8', input: `BEGIN;\n${sql}\nCOMMIT;\n`, env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() } })
    if (r.status !== 0) { console.error(`apply-tables: FAILED, nothing was kept\n${(r.stderr || r.stdout || '').replaceAll(url.password, '***').replaceAll(url.hostname, '***').slice(0, 1500)}`); process.exitCode = 1 }
    const now = await look()
    console.log(`after: ${now.ours} coworkers tables, ${now.notLocked} not locked, ${files.length} files; Forge's own tables ${now.others === before.others ? 'unchanged' : 'CHANGED'}`)
    if (now.notLocked > 0 || now.others !== before.others) process.exitCode = 1
  }
} finally {
  await db.$disconnect()
}
