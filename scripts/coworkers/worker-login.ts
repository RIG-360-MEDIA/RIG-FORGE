// Makes the worker's own login in a Forge database, or brings its rights up to date after new tables. Safe to run again.
//   node --import tsx scripts/coworkers/worker-login.ts --env .env --to public --firms rig360 --look
//   node --import tsx scripts/coworkers/worker-login.ts --env .env --to public --firms rig360 --confirm-production --hand-to "ssh server 'cat > file'"
// With --hand-to it makes a new password and gives the whole DATABASE_URL line to that command, on its input. The password is
// never shown and never kept here. Without it the rights are renewed and the password stays.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { PrismaClient } from '@prisma/client'

import { FORGE_RIGHTS, loginSteps, scram, type Column } from '../../lib/coworkers/worker-login'

const ROLE = 'coworkers_worker'
const args = process.argv.slice(2)
const opt = (name: string): string => { const i = args.indexOf(`--${name}`); return i < 0 ? '' : (args[i + 1] ?? '') }
const has = (name: string): boolean => args.includes(`--${name}`)
const stop = (why: string): never => { console.error(`worker-login: ${why}`); process.exit(2) }

async function main(): Promise<void> {
  const [to, firms] = [opt('to'), opt('firms').split(',').filter(Boolean)]
  if (!['dev_perm', 'public'].includes(to)) stop('say --to dev_perm or --to public')
  if (firms.length === 0) stop('say which firms with --firms')
  if (to === 'public' && !has('look') && !has('confirm-production')) stop('the live database needs --confirm-production')
  const line = /^\s*DIRECT_URL\s*=\s*["']?([^"'\r\n]*)/m.exec(readFileSync(path.resolve(opt('env') || stop('say which settings file with --env')), 'utf8'))?.[1]
  const url = new URL(line ?? stop('no DIRECT_URL in that file'))
  if ((url.searchParams.get('schema') ?? 'public') !== to) stop(`that file does not point at ${to}`)

  const db = new PrismaClient({ datasourceUrl: url.toString() })
  try {
    const columns = await db.$queryRawUnsafe<Column[]>(`SELECT c.relname::text AS "table", a.attname::text AS "column" FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped WHERE c.relkind = 'r' AND c.relnamespace = $1::regnamespace ORDER BY a.attnum`, to)
    const known = (await db.$queryRawUnsafe<{ id: string }[]>(`SELECT "id" FROM "Organization"`)).map((o) => o.id)
    const strange = firms.filter((f) => !known.includes(f))
    if (strange.length > 0) stop(`no such firm: ${strange.join(', ')}`)
    const there = (await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_roles WHERE rolname = $1`, ROLE)).length > 0
    // The login sees one firm only because each table is locked by row, and because no older rule opens it to everybody.
    const tables = [...Object.keys(FORGE_RIGHTS), ...new Set(columns.map((c) => c.table).filter((t) => t.startsWith('Coworker')))]
    const open = await db.$queryRawUnsafe<{ t: string }[]>(
      `SELECT c.relname::text AS t FROM pg_class c WHERE c.relnamespace = $1::regnamespace AND c.relname = ANY($2::text[])
         AND (NOT c.relrowsecurity OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND 0 = ANY(p.polroles)))`, to, tables)
    if (open.length > 0) stop(`these tables are open to every login: ${open.map((o) => o.t).join(', ')}`)
    const away = Object.keys(FORGE_RIGHTS).filter((t) => !columns.some((c) => c.table === t))
    if (away.length > 0) console.log(`not in this database: ${away.join(', ')}`)
    const hand = opt('hand-to')
    if (!there && !hand && !has('look')) stop('a new login needs --hand-to, or nobody would have its password')
    const password = randomBytes(24).toString('hex')
    const steps = loginSteps({ role: ROLE, schema: to, firms, columns, ...(hand ? { secret: scram(password) } : {}) })
    console.log(`${there ? 'the login is there' : 'no login yet'}; ${steps.length} steps for ${new Set(columns.map((c) => c.table)).size} tables, firms: ${firms.join(', ')}`)
    if (has('look')) return
    for (const step of steps) {
      // Two seconds at most for each table, and again when it was in use: nobody in Forge waits long because of this.
      for (let i = 0; ; i++) {
        try { await db.$transaction([db.$executeRawUnsafe(`SET LOCAL lock_timeout = '2s'`), db.$executeRawUnsafe(step)]); break } catch (e) {
          if (i >= 5 || !/lock timeout|55P03/.test(String(e))) throw new Error(`failed at: ${step.replace(/PASSWORD '.*'/, 'PASSWORD ***').slice(0, 160)}: ${String(e).split('\n').pop()!.slice(0, 200)}`)
        }
      }
    }
    console.log('rights are set')
    if (!hand) return
    // The pooler knows its customers as "<login>.<project>".
    const own = new URL(url.toString())
    own.username = [ROLE, ...decodeURIComponent(url.username).split('.').slice(1)].join('.')
    own.password = password
    own.searchParams.set('connection_limit', '8')
    const r = spawnSync(hand, { shell: true, encoding: 'utf8', input: `DATABASE_URL=${own.toString()}\n` })
    console.log(r.status === 0 ? 'handed over' : `NOT handed over (${r.status}). Run it again`)
    if (r.status !== 0) process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}
main().catch((e: unknown) => { console.error(`worker-login: ${e instanceof Error ? e.message : 'failed'}`); process.exit(1) })
