#!/usr/bin/env node
/**
 * Apply manual SQL files (prisma/manual/*.sql) to the SANDBOX schema only.
 *
 *   node scripts/ops/apply-sandbox-sql.mjs [--env .env.local] [--dry-run] <file.sql> [...]
 *
 * - Reads DIRECT_URL (else DATABASE_URL) from the env file. Refuses unless the
 *   URL's `schema` parameter is exactly `dev_perm`: this script never touches
 *   production (`public`).
 * - Rewrites every `public.` to `dev_perm.` and `search_path = public` to
 *   `search_path = dev_perm` (functions), then refuses if any `public`
 *   reference is left.
 * - Runs the result with `prisma db execute`, passing the URL through the
 *   child's environment (never argv, never printed).
 * --dry-run prints the rewritten SQL instead of running it.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const SANDBOX = 'dev_perm'

function parseEnv(file) {
  const out = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

export function sandboxSchemaOf(url) {
  try {
    return new URL(url).searchParams.get('schema')
  } catch {
    return null
  }
}

export function toSandbox(sql) {
  const out = sql
    .replace(/\bpublic\./g, `${SANDBOX}.`)
    .replace(/search_path\s*=\s*public\b/gi, `search_path = ${SANDBOX}`)
  const left = out.split(/\r?\n/).filter((l) => !/^\s*--/.test(l) && /\bpublic\b/i.test(l))
  if (left.length) throw new Error(`refusing: "public" still referenced after rewrite:\n${left.join('\n')}`)
  return out
}

function main() {
  const args = process.argv.slice(2)
  let envFile = '.env.local'
  let dry = false
  const files = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--env') envFile = args[++i]
    else if (args[i] === '--dry-run') dry = true
    else files.push(args[i])
  }
  if (!files.length) {
    console.error('usage: apply-sandbox-sql.mjs [--env .env.local] [--dry-run] <file.sql> [...]')
    process.exit(2)
  }
  const env = parseEnv(resolve(envFile))
  const url = env.DIRECT_URL || env.DATABASE_URL
  if (!url) { console.error('refusing: no DIRECT_URL or DATABASE_URL in ' + envFile); process.exit(2) }
  for (const key of ['DIRECT_URL', 'DATABASE_URL']) {
    if (env[key] && sandboxSchemaOf(env[key]) !== SANDBOX) {
      console.error(`refusing: ${key} does not point at schema=${SANDBOX} (it must never be production)`)
      process.exit(2)
    }
  }

  const dir = mkdtempSync(join(tmpdir(), 'sandbox-sql-'))
  try {
    for (const f of files) {
      const sql = toSandbox(readFileSync(resolve(f), 'utf8'))
      if (dry) { console.log(`-- ${f}\n${sql}`); continue }
      const tmp = join(dir, 'apply.sql')
      writeFileSync(tmp, sql)
      const r = spawnSync('pnpm', ['exec', 'prisma', 'db', 'execute', '--schema', 'prisma/schema.prisma', '--file', tmp], {
        env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
        encoding: 'utf8',
        shell: process.platform === 'win32',
      })
      // Prisma's own output does not include the URL; still, never echo env.
      if (r.status !== 0) {
        console.error(`FAILED ${f}\n${(r.stderr || r.stdout || '').slice(0, 2000)}`)
        process.exit(1)
      }
      console.log(`applied ${f} to ${SANDBOX}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Unit tests import toSandbox/sandboxSchemaOf without running anything.
if (!process.env.APPLY_SANDBOX_SQL_IMPORT_ONLY) main()
