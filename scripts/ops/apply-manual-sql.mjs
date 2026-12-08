// Apply prisma/manual SQL in the order of prisma/manual/ORDER.txt.
//
//   node scripts/ops/apply-manual-sql.mjs --url-env DATABASE_URL [--schema public]
//        [--only file.sql,...] [--from file.sql] [--twice] [--include-data-changes]
//        [--confirm-production]
//
// - Each file runs in ONE transaction: it applies fully or not at all.
// - --schema X rewrites `public.` and `search_path = public` to X (sandbox: dev_perm).
// - Production (schema public on a non-local host) needs --confirm-production.
// - Files marked "!" in ORDER.txt change or delete data: skipped unless
//   --include-data-changes (owner's explicit OK required).
// - --twice applies everything a second time (CI: every file must be re-runnable).
// Prints file names and statement counts only, never the connection string.
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const argv = process.argv.slice(2)
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const flag = (n) => argv.includes(`--${n}`)

const urlEnv = opt('url-env', 'DATABASE_URL')
const url = process.env[urlEnv]
if (!url) { console.error(`apply-manual-sql: ${urlEnv} is not set`); process.exit(2) }
const schema = opt('schema', 'public')
const host = (() => { try { return new URL(url).hostname } catch { return '' } })()
const local = ['localhost', '127.0.0.1', '::1', 'postgres'].includes(host)
if (schema === 'public' && !local && !flag('confirm-production')) {
  console.error('apply-manual-sql: this is production (schema public, remote host); add --confirm-production after the owner OKs it')
  process.exit(2)
}

const dir = path.join('prisma', 'manual')
const order = fs.readFileSync(path.join(dir, 'ORDER.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
const listed = new Set(order.map((l) => l.replace(/^!/, '')))
const unlisted = fs.readdirSync(dir).filter((f) => f.endsWith('.sql') && !listed.has(f))
if (unlisted.length) { console.error(`apply-manual-sql: not in ORDER.txt: ${unlisted.join(', ')}`); process.exit(2) }

let files = order.filter((l) => !l.startsWith('!') || flag('include-data-changes')).map((l) => l.replace(/^!/, ''))
const only = opt('only', '')
if (only) files = files.filter((f) => only.split(',').includes(f))
const from = opt('from', '')
if (from) files = files.slice(Math.max(0, files.indexOf(from)))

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
  return out
}

const db = new PrismaClient({ datasourceUrl: url })
try {
  for (let run = 1; run <= (flag('twice') ? 2 : 1); run++) {
    for (const f of files) {
      let sql = fs.readFileSync(path.join(dir, f), 'utf8')
      if (schema !== 'public') sql = sql.replaceAll('public.', `${schema}.`).replaceAll('search_path = public', `search_path = ${schema}`)
      const stmts = statements(sql)
      await db.$transaction(async (tx) => { for (const s of stmts) await tx.$executeRawUnsafe(s) }, { timeout: 120_000 })
      console.log(`run ${run}: ${f} ok (${stmts.length} statements)`)
    }
  }
} catch (e) {
  console.error('apply-manual-sql: FAILED:', e instanceof Error ? e.message.split('\n').slice(-3).join(' ') : e)
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
