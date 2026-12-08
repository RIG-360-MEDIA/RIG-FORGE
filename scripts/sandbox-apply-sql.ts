/**
 * Apply a prisma/manual SQL file to the SANDBOX schema (dev_perm) only.
 *
 *   npx tsx scripts/sandbox-apply-sql.ts prisma/manual/<file>.sql [--env .env.local] [--dry]
 *
 * The manual SQL files are written for production (`public.`). This rewrites
 * every `public.` to `dev_perm.` and every `search_path = public` (function
 * bodies) to `search_path = dev_perm`, refuses to run if any `public`
 * reference is left, and refuses any database URL whose schema is not
 * dev_perm. Production SQL is applied by the owner, never by this script.
 * The URL is never printed.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const file = argv.find((a) => a.endsWith('.sql'))
const dry = argv.includes('--dry')

export function toSandboxSql(sql: string): string {
  const out = sql
    .replace(/\bpublic\./g, 'dev_perm.')
    .replace(/search_path\s*=\s*public\b/gi, 'search_path = dev_perm')
  // Anything still naming the public schema (outside comments) would touch production objects.
  const code = out.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  if (/\bpublic\b/i.test(code)) throw new Error('the SQL still names the public schema after rewriting; refusing')
  return out
}

function main() {
  if (!file) throw new Error('usage: sandbox-apply-sql.ts <file.sql> [--env .env.local] [--dry]')
  loadEnvFile(opt('env', '.env.local'))
  const url = requireSandboxUrl(process.env.DIRECT_URL || process.env.DATABASE_URL)
  const sql = toSandboxSql(fs.readFileSync(file, 'utf8'))
  const tmp = path.join(os.tmpdir(), `sandbox-${path.basename(file)}`)
  fs.writeFileSync(tmp, sql)
  if (dry) {
    console.log(`dry run: ${sql.split('\n').length} lines rewritten for dev_perm at ${tmp}`)
    return
  }
  // The URL goes in the child's environment, never on the command line.
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'db', 'execute', '--file', tmp, '--schema', 'prisma/schema.prisma'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
    shell: process.platform === 'win32',
  })
  fs.unlinkSync(tmp)
  console.log(`applied ${path.basename(file)} to dev_perm`)
}

if (process.argv[1] && /sandbox-apply-sql/.test(process.argv[1])) {
  try { main() } catch (e) { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>') : e); process.exit(1) }
}
