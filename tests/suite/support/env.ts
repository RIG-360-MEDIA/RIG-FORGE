/**
 * Suite settings and the safety checks that keep it off production data.
 *
 *   FORGE_BASE_URL     server under test (default http://localhost:3010). Must be local.
 *   FORGE_ENV_FILE     app env file; its DATABASE_URL is used to seed fixtures.
 *   FORGE_TEST_SCHEMA  sandbox schema (default dev_perm). "public" is refused.
 *   FORGE_SERVER_MODE  "start" (production build, default) or "dev" (`next dev`).
 *                      Per-company scoping only works in "start"; see README.
 *   FORGE_LIVE_NAS=1   the server has NAS/Qdrant keys: run read-only Files/Bylaws checks.
 */
import fs from 'node:fs'
import path from 'node:path'

export const BASE_URL = process.env.FORGE_BASE_URL || 'http://localhost:3010'
export const SCHEMA = process.env.FORGE_TEST_SCHEMA || 'dev_perm'
export const SERVER_MODE = (process.env.FORGE_SERVER_MODE || 'start') as 'start' | 'dev'
export const LIVE_NAS = process.env.FORGE_LIVE_NAS === '1'
export const REPO_ROOT = path.resolve(__dirname, '../../..')
export const STATE_DIR = path.resolve(__dirname, '../.results')
export const STATE_FILE = path.join(STATE_DIR, 'fixtures.json')

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/)
    if (m) out[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
  }
  return out
}

/** Refuse to run against anything but a local server on a sandbox schema. */
export function assertSafeTarget(): void {
  const u = new URL(BASE_URL)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
    throw new Error(`FORGE_BASE_URL must be a local server (got ${u.hostname}). This suite writes data and never runs against production.`)
  }
  if (!/^[a-z_][a-z0-9_]*$/i.test(SCHEMA) || SCHEMA.toLowerCase() === 'public') {
    throw new Error(`FORGE_TEST_SCHEMA "${SCHEMA}" is not a sandbox schema.`)
  }
}

/** A value from the app env file (for checks that must sign tokens like the server does). */
export function appEnv(key: string): string | undefined {
  const file = process.env.FORGE_ENV_FILE
  return process.env[`FORGE_${key}`] ?? (file ? readEnvFile(file)[key] : undefined)
}

/** The sandbox DATABASE_URL (schema forced), for seeding and DB-level checks. */
export function sandboxDatabaseUrl(): string {
  const file = process.env.FORGE_ENV_FILE
  const raw = process.env.FORGE_DATABASE_URL || (file ? readEnvFile(file).DIRECT_URL || readEnvFile(file).DATABASE_URL : '')
  if (!raw) throw new Error('Set FORGE_ENV_FILE (the app .env) or FORGE_DATABASE_URL so the suite can seed its fixtures.')
  const u = new URL(raw)
  u.searchParams.set('schema', SCHEMA)
  // One connection is plenty for fixtures and keeps the pooler happy.
  if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '3')
  return u.toString()
}
